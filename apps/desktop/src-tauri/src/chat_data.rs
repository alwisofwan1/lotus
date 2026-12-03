//! The Data tab beside a Chat: reads a SQLite database from the chat's project, read-only.
//!
//! Security model (decided with the user, see GLOSSARY "Data tab"):
//! - A path is accepted only when it resolves inside the chat's folder, or when the person picked it
//!   in the native file dialog opened by Rust. The frontend never gets to name a free path.
//! - The file is opened `SQLITE_OPEN_READ_ONLY` without URI parsing, and an authorizer allows only
//!   reads: SELECT, column reads, functions other than `load_extension`, and a short list of PRAGMAs
//!   that read. `ATTACH` (which would reach another file) and every write are refused.
//! - One query returns at most `MAX_ROWS` rows and is interrupted after `QUERY_BUDGET`.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

pub const MAX_ROWS: usize = 1000;
pub const QUERY_BUDGET: Duration = Duration::from_secs(5);
/// Above this many rows a table's count is an estimate.
pub const EXACT_COUNT_CAP: u64 = 100_000;
/// A text cell longer than this arrives cut, with `cut: true`.
pub const CELL_TEXT_CAP: usize = 16 * 1024;

const SCAN_DEPTH: usize = 4;
const SCAN_CAP: usize = 50;
const SCAN_EXTENSIONS: [&str; 3] = ["sqlite", "sqlite3", "db"];
const SCAN_SKIP_DIRS: [&str; 7] = [
    "node_modules",
    ".git",
    "target",
    ".next",
    ".venv",
    "venv",
    "__pycache__",
];
const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";

/// PRAGMAs that only read. Anything else is refused by the authorizer.
const READ_PRAGMAS: [&str; 11] = [
    "table_info",
    "table_xinfo",
    "table_list",
    "index_list",
    "index_info",
    "index_xinfo",
    "foreign_key_list",
    "data_version",
    "page_count",
    "page_size",
    "freelist_count",
];

// ---------------------------------------------------------------------------------------------
// Finding database files

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DbFile {
    /// Relative to the chat's folder, or absolute for a file picked in the dialog.
    pub path: String,
    pub size: u64,
    /// True when the file came from the dialog and lives outside the chat's folder.
    pub picked: bool,
}

/// SQLite files in `root`, at most `SCAN_DEPTH` folders deep and `SCAN_CAP` files. Symlinks are
/// not followed, so the scan never leaves the folder.
pub fn scan(root: &Path) -> Vec<DbFile> {
    let mut found = Vec::new();
    scan_dir(root, root, 0, &mut found);
    found.sort_by(|a, b| a.path.cmp(&b.path));
    found
}

fn scan_dir(root: &Path, dir: &Path, depth: usize, found: &mut Vec<DbFile>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        if found.len() >= SCAN_CAP {
            return;
        }
        let Ok(meta) = entry.path().symlink_metadata() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if meta.is_dir() {
            if depth + 1 < SCAN_DEPTH && !SCAN_SKIP_DIRS.contains(&name.as_str()) {
                scan_dir(root, &entry.path(), depth + 1, found);
            }
            continue;
        }
        if !meta.is_file() || !has_db_extension(&name) || !has_sqlite_header(&entry.path()) {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or(name);
        found.push(DbFile {
            path: rel,
            size: meta.len(),
            picked: false,
        });
    }
}

fn has_db_extension(name: &str) -> bool {
    Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| SCAN_EXTENSIONS.iter().any(|x| x.eq_ignore_ascii_case(e)))
}

pub fn has_sqlite_header(path: &Path) -> bool {
    let mut head = [0u8; 16];
    fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut head))
        .is_ok()
        && &head == SQLITE_MAGIC
}

/// Resolves `path` for reading: inside `root` (relative or absolute), or one of the `picked` files.
/// Anything else, including a symlink that points out of `root`, is refused.
pub fn resolve(root: &Path, picked: &HashSet<PathBuf>, path: &str) -> Result<PathBuf, String> {
    let root = root
        .canonicalize()
        .map_err(|e| format!("The chat's folder cannot be read: {e}"))?;
    let raw = Path::new(path);
    let joined = if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        root.join(raw)
    };
    let real = joined
        .canonicalize()
        .map_err(|_| "This database file no longer exists.".to_string())?;
    if !(real.starts_with(&root) || picked.contains(&real)) {
        return Err("The Data tab reads only databases in this chat's folder, or one you open with Open file….".into());
    }
    if !has_sqlite_header(&real) {
        return Err("This file is not a SQLite database.".into());
    }
    Ok(real)
}

// ---------------------------------------------------------------------------------------------
// Opening

/// How the file on disk is told apart from a new file at the same path (`migrate reset`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct FileIdentity(u64, u64);

pub fn identity(path: &Path) -> Option<FileIdentity> {
    let meta = fs::metadata(path).ok()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(FileIdentity(meta.dev(), meta.ino()))
    }
    #[cfg(not(unix))]
    {
        let created = meta
            .created()
            .ok()?
            .duration_since(std::time::UNIX_EPOCH)
            .ok()?;
        Some(FileIdentity(
            created.as_secs(),
            created.subsec_nanos() as u64,
        ))
    }
}

pub fn open(path: &Path) -> Result<Connection, String> {
    // No SQLITE_OPEN_URI: a "file:…?mode=rw" name must stay a plain file name.
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(path, flags).map_err(friendly)?;
    conn.busy_timeout(Duration::from_millis(250))
        .map_err(friendly)?;
    conn.authorizer(Some(authorize));
    // Reading the schema here turns an encrypted or broken file into an error at open time.
    conn.query_row("SELECT count(*) FROM sqlite_schema", [], |r| {
        r.get::<_, i64>(0)
    })
    .map_err(friendly)?;
    Ok(conn)
}

fn authorize(ctx: AuthContext<'_>) -> Authorization {
    match ctx.action {
        AuthAction::Select | AuthAction::Read { .. } | AuthAction::Recursive => {
            Authorization::Allow
        }
        AuthAction::Function { function_name }
            if !function_name.eq_ignore_ascii_case("load_extension") =>
        {
            Authorization::Allow
        }
        AuthAction::Pragma { pragma_name, .. }
            if READ_PRAGMAS
                .iter()
                .any(|p| p.eq_ignore_ascii_case(pragma_name)) =>
        {
            Authorization::Allow
        }
        _ => Authorization::Deny,
    }
}

/// One plain sentence for the errors a person can meet.
fn friendly(e: rusqlite::Error) -> String {
    use rusqlite::ffi::ErrorCode;
    match &e {
        rusqlite::Error::SqliteFailure(f, msg) => match f.code {
            ErrorCode::NotADatabase => {
                "This file is encrypted or damaged, so Lotus cannot read it.".into()
            }
            ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked => BUSY.into(),
            ErrorCode::OperationInterrupted => format!(
                "The query took longer than {} seconds and was stopped.",
                QUERY_BUDGET.as_secs()
            ),
            ErrorCode::AuthorizationForStatementDenied => {
                "The Data tab only reads. This statement is not allowed.".into()
            }
            ErrorCode::ReadOnly => "The Data tab only reads. This statement is not allowed.".into(),
            _ => msg.clone().unwrap_or_else(|| e.to_string()),
        },
        _ => e.to_string(),
    }
}

/// The error text the frontend recognises as "try again in a moment".
pub const BUSY: &str = "busy";
/// The error text the frontend recognises as "this chat runs on another machine".
pub const REMOTE: &str = "remote";

// ---------------------------------------------------------------------------------------------
// Reading

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TableInfo {
    pub name: String,
    /// "table" or "view".
    pub kind: String,
    /// Exact up to `EXACT_COUNT_CAP`, an estimate above it (`approx`). `None` for a view, or a
    /// large table without rowid.
    pub count: Option<u64>,
    pub approx: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    pub name: String,
    pub decl_type: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "t", rename_all = "camelCase")]
pub enum Cell {
    Null,
    Int { v: i64 },
    Real { v: f64 },
    Text { v: String, cut: bool },
    Blob { size: usize },
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rows {
    pub columns: Vec<Column>,
    pub rows: Vec<Vec<Cell>>,
    /// More rows exist after these.
    pub more: bool,
    pub ms: u64,
}

pub fn tables(conn: &Connection) -> Result<Vec<TableInfo>, String> {
    let mut stmt = conn
        .prepare("SELECT name, type FROM sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map_err(friendly)?;
    let listed: Vec<(String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(friendly)?
        .collect::<Result<_, _>>()
        .map_err(friendly)?;
    Ok(listed
        .into_iter()
        .map(|(name, kind)| {
            let (count, approx) = if kind == "table" {
                count_rows(conn, &name)
            } else {
                (None, false)
            };
            TableInfo {
                name,
                kind,
                count,
                approx,
            }
        })
        .collect())
}

fn count_rows(conn: &Connection, table: &str) -> (Option<u64>, bool) {
    let t = quote_ident(table);
    let capped = format!(
        "SELECT count(*) FROM (SELECT 1 FROM {t} LIMIT {})",
        EXACT_COUNT_CAP + 1
    );
    match conn.query_row(&capped, [], |r| r.get::<_, i64>(0)) {
        Ok(n) if (n as u64) <= EXACT_COUNT_CAP => (Some(n as u64), false),
        Ok(_) => {
            // Large: max(rowid) is instant and close enough for "~1.2M".
            let est = conn
                .query_row(&format!("SELECT max(rowid) FROM {t}"), [], |r| {
                    r.get::<_, Option<i64>>(0)
                })
                .ok()
                .flatten();
            (
                est.map(|n| n.max(EXACT_COUNT_CAP as i64 + 1) as u64)
                    .or(Some(EXACT_COUNT_CAP + 1)),
                true,
            )
        }
        Err(_) => (None, false),
    }
}

pub fn columns(conn: &Connection, table: &str) -> Result<Vec<Column>, String> {
    let mut stmt = conn
        .prepare("SELECT name, type FROM pragma_table_info(?1)")
        .map_err(friendly)?;
    let cols: Vec<Column> = stmt
        .query_map([table], |r| {
            Ok(Column {
                name: r.get(0)?,
                decl_type: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
            })
        })
        .map_err(friendly)?
        .collect::<Result<_, _>>()
        .map_err(friendly)?;
    if cols.is_empty() {
        return Err(format!("There is no table named {table}."));
    }
    Ok(cols)
}

#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRequest {
    pub table: String,
    pub sort: Option<String>,
    #[serde(default)]
    pub desc: bool,
    pub filter: Option<String>,
    #[serde(default)]
    pub offset: usize,
}

/// One page of a table. Table and sort column are checked against the schema before they are
/// quoted into the SQL; the filter text only ever travels as a bound parameter.
pub fn page(conn: &Connection, req: &PageRequest) -> Result<Rows, String> {
    let cols = columns(conn, &req.table)?;
    let mut sql = format!("SELECT * FROM {}", quote_ident(&req.table));
    let filter = req
        .filter
        .as_deref()
        .map(str::trim)
        .filter(|f| !f.is_empty());
    if filter.is_some() {
        let any = cols
            .iter()
            .map(|c| format!("CAST({} AS TEXT) LIKE ?1 ESCAPE '\\'", quote_ident(&c.name)))
            .collect::<Vec<_>>()
            .join(" OR ");
        sql.push_str(&format!(" WHERE {any}"));
    }
    match &req.sort {
        Some(col) if cols.iter().any(|c| &c.name == col) => {
            sql.push_str(&format!(
                " ORDER BY {} {}",
                quote_ident(col),
                if req.desc { "DESC" } else { "ASC" }
            ));
        }
        Some(col) => return Err(format!("There is no column named {col}.")),
        None => {}
    }
    sql.push_str(&format!(" LIMIT {} OFFSET {}", MAX_ROWS + 1, req.offset));
    let pattern = filter.map(|f| {
        format!(
            "%{}%",
            f.replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        )
    });
    let params: Vec<&dyn rusqlite::ToSql> = match &pattern {
        Some(p) => vec![p],
        None => vec![],
    };
    let mut rows = run(conn, &sql, &params)?;
    rows.columns = cols; // SELECT * keeps the schema's order, and the schema knows the types.
    Ok(rows)
}

/// The person's own SELECT. One statement only; the authorizer refuses anything but a read.
pub fn query(conn: &Connection, sql: &str) -> Result<Rows, String> {
    let sql = sql.trim().trim_end_matches(';').trim();
    if sql.is_empty() {
        return Err("Write a SELECT first.".into());
    }
    if has_second_statement(sql) {
        return Err("Run one statement at a time.".into());
    }
    let wrapped = format!("SELECT * FROM ({sql}) LIMIT {}", MAX_ROWS + 1);
    // A statement that cannot be wrapped (PRAGMA, VALUES with ORDER BY…) runs as written.
    match conn.prepare(&wrapped) {
        Ok(_) => run(conn, &wrapped, &[]),
        Err(_) => run(conn, sql, &[]),
    }
}

/// True when `sql` holds a `;` followed by more SQL, outside quotes and comments. (rusqlite 0.32
/// prepares only the first statement and drops the rest silently, so this is checked here.)
fn has_second_statement(sql: &str) -> bool {
    let b = sql.as_bytes();
    let mut i = 0;
    let mut ended = false;
    while i < b.len() {
        let c = b[i];
        match c {
            b'\'' | b'"' | b'`' | b'[' => {
                if ended {
                    return true;
                }
                let close = if c == b'[' { b']' } else { c };
                i += 1;
                while i < b.len() && b[i] != close {
                    i += 1;
                }
            }
            b'-' if b.get(i + 1) == Some(&b'-') => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'/' if b.get(i + 1) == Some(&b'*') => {
                i += 2;
                while i + 1 < b.len() && !(b[i] == b'*' && b[i + 1] == b'/') {
                    i += 1;
                }
                i += 1;
            }
            b';' => ended = true,
            c if c.is_ascii_whitespace() => {}
            _ if ended => return true,
            _ => {}
        }
        i += 1;
    }
    false
}

fn run(conn: &Connection, sql: &str, params: &[&dyn rusqlite::ToSql]) -> Result<Rows, String> {
    let started = Instant::now();
    let deadline = started + QUERY_BUDGET;
    conn.progress_handler(10_000, Some(move || Instant::now() > deadline));
    let result = (|| {
        let mut stmt = conn.prepare(sql).map_err(friendly)?;
        if !stmt.readonly() {
            return Err("The Data tab only reads. This statement is not allowed.".to_string());
        }
        let columns: Vec<Column> = stmt
            .column_names()
            .into_iter()
            .map(|name| Column {
                name: name.to_string(),
                decl_type: String::new(),
            })
            .collect();
        let width = columns.len();
        let mut rows = Vec::new();
        let mut more = false;
        let mut cursor = stmt.query(params).map_err(friendly)?;
        while let Some(row) = cursor.next().map_err(friendly)? {
            if rows.len() == MAX_ROWS {
                more = true;
                break;
            }
            rows.push(
                (0..width)
                    .map(|i| cell(row.get_ref(i).unwrap_or(ValueRef::Null)))
                    .collect(),
            );
        }
        Ok(Rows {
            columns,
            rows,
            more,
            ms: started.elapsed().as_millis() as u64,
        })
    })();
    conn.progress_handler(0, None::<fn() -> bool>);
    result
}

fn cell(v: ValueRef<'_>) -> Cell {
    match v {
        ValueRef::Null => Cell::Null,
        ValueRef::Integer(v) => Cell::Int { v },
        ValueRef::Real(v) => Cell::Real { v },
        ValueRef::Text(b) => {
            let s = String::from_utf8_lossy(b);
            if s.len() > CELL_TEXT_CAP {
                let mut end = CELL_TEXT_CAP;
                while !s.is_char_boundary(end) {
                    end -= 1;
                }
                Cell::Text {
                    v: s[..end].to_string(),
                    cut: true,
                }
            } else {
                Cell::Text {
                    v: s.into_owned(),
                    cut: false,
                }
            }
        }
        ValueRef::Blob(b) => Cell::Blob { size: b.len() },
    }
}

pub fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

// ---------------------------------------------------------------------------------------------
// Live: one open reader per file, so `data_version` compares against the same connection.

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    /// Changes whenever another connection commits to the file.
    pub version: i64,
    /// True when the file at the path is a new file (deleted and made again); the reader was
    /// reopened and the frontend should read columns again.
    pub replaced: bool,
    pub size: u64,
}

struct Reader {
    conn: Connection,
    identity: Option<FileIdentity>,
}

#[derive(Default)]
pub struct DataState {
    readers: Mutex<HashMap<PathBuf, Arc<Mutex<Reader>>>>,
    /// Files outside a chat's folder the person chose in the dialog this session.
    picked: Mutex<HashSet<PathBuf>>,
}

impl DataState {
    pub fn picked(&self) -> HashSet<PathBuf> {
        self.picked.lock().clone()
    }

    pub fn add_picked(&self, path: PathBuf) {
        self.picked.lock().insert(path);
    }

    fn reader(&self, path: &Path) -> Result<Arc<Mutex<Reader>>, String> {
        if let Some(r) = self.readers.lock().get(path) {
            return Ok(Arc::clone(r));
        }
        let reader = Arc::new(Mutex::new(Reader {
            conn: open(path)?,
            identity: identity(path),
        }));
        self.readers
            .lock()
            .insert(path.to_path_buf(), Arc::clone(&reader));
        Ok(reader)
    }

    /// Runs `f` on the file's reader, reopening it first when the file was replaced.
    pub fn with<T>(
        &self,
        path: &Path,
        f: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        let reader = self.reader(path)?;
        let mut reader = reader.lock();
        let now = identity(path);
        if now != reader.identity {
            *reader = Reader {
                conn: open(path)?,
                identity: now,
            };
        }
        f(&reader.conn)
    }

    pub fn probe(&self, path: &Path) -> Result<Probe, String> {
        let reader = self.reader(path)?;
        let mut reader = reader.lock();
        let now = identity(path);
        let replaced = now != reader.identity;
        if replaced {
            *reader = Reader {
                conn: open(path)?,
                identity: now,
            };
        }
        let version = reader
            .conn
            .query_row("PRAGMA data_version", [], |r| r.get(0))
            .map_err(friendly)?;
        let size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        Ok(Probe {
            version,
            replaced,
            size,
        })
    }

    /// Closes the reader when the tab closes, so the file is not held open.
    pub fn close(&self, path: &Path) {
        self.readers.lock().remove(path);
    }
}

// ---------------------------------------------------------------------------------------------
// Commands: every path is resolved against the thread's own folder, looked up in Rust.

pub type Shared = Arc<DataState>;

fn locate(
    runtime: &crate::chat_runtime::ChatRuntime,
    state: &DataState,
    thread_id: &str,
    path: &str,
) -> Result<PathBuf, String> {
    let folder = runtime.local_folder(thread_id)?;
    resolve(Path::new(&folder), &state.picked(), path)
}

pub fn cmd_list(
    runtime: &crate::chat_runtime::ChatRuntime,
    thread_id: &str,
) -> Result<Vec<DbFile>, String> {
    let folder = runtime.local_folder(thread_id)?;
    Ok(scan(Path::new(&folder)))
}

/// Shows the macOS file dialog from Rust; only a file chosen here may live outside the folder.
pub fn cmd_pick(
    app: &tauri::AppHandle,
    runtime: &crate::chat_runtime::ChatRuntime,
    state: &DataState,
    thread_id: &str,
) -> Result<Option<DbFile>, String> {
    use tauri_plugin_dialog::DialogExt;
    let folder = PathBuf::from(runtime.local_folder(thread_id)?);
    let Some(choice) = app
        .dialog()
        .file()
        .set_title("Open a SQLite database")
        .set_directory(&folder)
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let chosen = choice.into_path().map_err(|e| e.to_string())?;
    let real = chosen.canonicalize().map_err(|e| e.to_string())?;
    if !has_sqlite_header(&real) {
        return Err("This file is not a SQLite database.".into());
    }
    let size = fs::metadata(&real).map(|m| m.len()).unwrap_or(0);
    let root = folder.canonicalize().map_err(|e| e.to_string())?;
    if let Ok(rel) = real.strip_prefix(&root) {
        return Ok(Some(DbFile {
            path: rel.to_string_lossy().replace('\\', "/"),
            size,
            picked: false,
        }));
    }
    state.add_picked(real.clone());
    Ok(Some(DbFile {
        path: real.to_string_lossy().to_string(),
        size,
        picked: true,
    }))
}

pub fn cmd_tables(
    runtime: &crate::chat_runtime::ChatRuntime,
    state: &DataState,
    thread_id: &str,
    path: &str,
) -> Result<Vec<TableInfo>, String> {
    let real = locate(runtime, state, thread_id, path)?;
    state.with(&real, tables)
}

pub fn cmd_page(
    runtime: &crate::chat_runtime::ChatRuntime,
    state: &DataState,
    thread_id: &str,
    path: &str,
    req: &PageRequest,
) -> Result<Rows, String> {
    let real = locate(runtime, state, thread_id, path)?;
    state.with(&real, |c| page(c, req))
}

pub fn cmd_query(
    runtime: &crate::chat_runtime::ChatRuntime,
    state: &DataState,
    thread_id: &str,
    path: &str,
    sql: &str,
) -> Result<Rows, String> {
    let real = locate(runtime, state, thread_id, path)?;
    state.with(&real, |c| query(c, sql))
}

pub fn cmd_probe(
    runtime: &crate::chat_runtime::ChatRuntime,
    state: &DataState,
    thread_id: &str,
    path: &str,
) -> Result<Probe, String> {
    let real = locate(runtime, state, thread_id, path)?;
    state.probe(&real)
}

pub fn cmd_close(
    runtime: &crate::chat_runtime::ChatRuntime,
    state: &DataState,
    thread_id: &str,
    path: &str,
) {
    if let Ok(real) = locate(runtime, state, thread_id, path) {
        state.close(&real);
    }
}

#[cfg(test)]
#[path = "chat_data_tests.rs"]
mod tests;
