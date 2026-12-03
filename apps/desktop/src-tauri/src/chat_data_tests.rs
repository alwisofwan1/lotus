use super::*;

fn make_db(path: &Path, sql: &str) {
    let conn = Connection::open(path).unwrap();
    conn.execute_batch(sql).unwrap();
}

fn orders(dir: &Path) -> PathBuf {
    let path = dir.join("dev.db");
    make_db(
        &path,
        "CREATE TABLE orders (id INTEGER PRIMARY KEY, status TEXT, total REAL, raw BLOB);
         INSERT INTO orders VALUES (1,'paid',18.0,x'0102'),(2,'pending',42.5,NULL),(3,'50%_off',9.99,NULL);
         CREATE VIEW paid AS SELECT * FROM orders WHERE status='paid';",
    );
    path
}

fn texts(rows: &Rows, col: usize) -> Vec<String> {
    rows.rows
        .iter()
        .map(|r| match &r[col] {
            Cell::Text { v, .. } => v.clone(),
            Cell::Int { v } => v.to_string(),
            other => format!("{other:?}"),
        })
        .collect()
}

#[test]
fn scan_finds_sqlite_files_only_and_skips_heavy_folders() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir_all(root.join("prisma")).unwrap();
    fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
    fs::create_dir_all(root.join("a/b/c/d")).unwrap();
    make_db(&root.join("prisma/dev.db"), "CREATE TABLE t(x);");
    make_db(
        &root.join("node_modules/pkg/x.sqlite"),
        "CREATE TABLE t(x);",
    );
    make_db(&root.join("a/b/c/d/deep.sqlite3"), "CREATE TABLE t(x);");
    make_db(&root.join("a/b/c/near.sqlite3"), "CREATE TABLE t(x);");
    fs::write(root.join("fake.db"), b"not sqlite at all, just text").unwrap();
    fs::write(
        root.join("notes.txt"),
        b"SQLite format 3\0 but wrong extension",
    )
    .unwrap();

    let paths: Vec<String> = scan(root).into_iter().map(|f| f.path).collect();
    assert_eq!(paths, vec!["a/b/c/near.sqlite3", "prisma/dev.db"]);
}

#[cfg(unix)]
#[test]
fn scan_and_resolve_do_not_follow_a_symlink_out_of_the_folder() {
    let outside = tempfile::tempdir().unwrap();
    let secret = outside.path().join("Cookies.db");
    make_db(&secret, "CREATE TABLE cookies(v);");
    let dir = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(&secret, dir.path().join("link.db")).unwrap();

    assert!(scan(dir.path()).is_empty());
    assert!(resolve(dir.path(), &HashSet::new(), "link.db").is_err());
}

#[test]
fn resolve_refuses_paths_outside_the_folder_unless_picked() {
    let outside = tempfile::tempdir().unwrap();
    let other = orders(outside.path());
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir_all(dir.path().join("sub")).unwrap();
    let inside = orders(&dir.path().join("sub"));

    assert_eq!(
        resolve(dir.path(), &HashSet::new(), "sub/dev.db").unwrap(),
        inside.canonicalize().unwrap()
    );
    assert!(resolve(dir.path(), &HashSet::new(), "../../../etc/passwd").is_err());
    assert!(resolve(dir.path(), &HashSet::new(), other.to_str().unwrap()).is_err());

    let picked: HashSet<PathBuf> = [other.canonicalize().unwrap()].into();
    assert!(resolve(dir.path(), &picked, other.to_str().unwrap()).is_ok());
}

#[test]
fn tables_lists_tables_and_views_with_counts() {
    let dir = tempfile::tempdir().unwrap();
    let conn = open(&orders(dir.path())).unwrap();
    let t = tables(&conn).unwrap();
    assert_eq!(
        t[0],
        TableInfo {
            name: "orders".into(),
            kind: "table".into(),
            count: Some(3),
            approx: false
        }
    );
    assert_eq!(
        t[1],
        TableInfo {
            name: "paid".into(),
            kind: "view".into(),
            count: None,
            approx: false
        }
    );
}

#[test]
fn a_large_table_gets_an_approximate_count() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("big.db");
    make_db(
        &path,
        "CREATE TABLE e(id INTEGER PRIMARY KEY);
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 120000) INSERT INTO e SELECT i FROM n;",
    );
    let t = tables(&open(&path).unwrap()).unwrap();
    assert_eq!(t[0].count, Some(120_000));
    assert!(t[0].approx);
}

#[test]
fn page_sorts_filters_and_types_cells() {
    let dir = tempfile::tempdir().unwrap();
    let conn = open(&orders(dir.path())).unwrap();

    let all = page(
        &conn,
        &PageRequest {
            table: "orders".into(),
            sort: Some("total".into()),
            desc: true,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(texts(&all, 0), vec!["2", "1", "3"]);
    assert_eq!(all.rows[1][3], Cell::Blob { size: 2 });
    assert_eq!(all.rows[0][3], Cell::Null);
    assert!(!all.more);

    // % and _ in the filter are literal, not wildcards.
    let off = page(
        &conn,
        &PageRequest {
            table: "orders".into(),
            filter: Some("50%_".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(texts(&off, 1), vec!["50%_off"]);
    let pend = page(
        &conn,
        &PageRequest {
            table: "orders".into(),
            filter: Some("pend".into()),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(pend.rows.len(), 1);
}

#[test]
fn page_refuses_unknown_tables_and_columns() {
    let dir = tempfile::tempdir().unwrap();
    let conn = open(&orders(dir.path())).unwrap();
    assert!(page(
        &conn,
        &PageRequest {
            table: "orders\"; DROP TABLE orders; --".into(),
            ..Default::default()
        }
    )
    .is_err());
    assert!(page(
        &conn,
        &PageRequest {
            table: "orders".into(),
            sort: Some("nope".into()),
            ..Default::default()
        }
    )
    .is_err());
}

#[test]
fn page_stops_at_the_row_cap_and_says_there_is_more() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("many.db");
    make_db(
        &path,
        "CREATE TABLE e(id INTEGER PRIMARY KEY);
         WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 1500) INSERT INTO e SELECT i FROM n;",
    );
    let conn = open(&path).unwrap();
    let first = page(
        &conn,
        &PageRequest {
            table: "e".into(),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(first.rows.len(), MAX_ROWS);
    assert!(first.more);
    let next = page(
        &conn,
        &PageRequest {
            table: "e".into(),
            offset: MAX_ROWS,
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(next.rows.len(), 500);
    assert!(!next.more);
}

#[test]
fn query_reads_but_refuses_every_write_attach_and_extension() {
    let dir = tempfile::tempdir().unwrap();
    let path = orders(dir.path());
    let other = dir.path().join("other.db");
    make_db(
        &other,
        "CREATE TABLE s(v); INSERT INTO s VALUES ('secret');",
    );
    let conn = open(&path).unwrap();

    let ok = query(&conn, "SELECT status FROM orders WHERE id = 2;").unwrap();
    assert_eq!(texts(&ok, 0), vec!["pending"]);
    assert!(query(&conn, "WITH x AS (SELECT 1 AS a) SELECT a FROM x").is_ok());
    assert!(query(&conn, "PRAGMA table_info(orders)").is_ok());

    for bad in [
        "DELETE FROM orders",
        "UPDATE orders SET status='x'",
        "INSERT INTO orders(status) VALUES ('x')",
        "DROP TABLE orders",
        "CREATE TABLE z(a)",
        &format!("ATTACH DATABASE '{}' AS o", other.display()),
        "SELECT load_extension('/tmp/evil')",
        "PRAGMA writable_schema = 1",
        "PRAGMA journal_mode = DELETE",
        "SELECT 1; DELETE FROM orders",
        "BEGIN",
    ] {
        assert!(query(&conn, bad).is_err(), "should refuse: {bad}");
    }
    let still = query(&conn, "SELECT count(*) FROM orders").unwrap();
    assert_eq!(still.rows[0][0], Cell::Int { v: 3 });
}

#[test]
fn a_runaway_query_is_stopped() {
    let dir = tempfile::tempdir().unwrap();
    let conn = open(&orders(dir.path())).unwrap();
    let started = Instant::now();
    let err = query(
        &conn,
        "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT count(*) FROM n",
    )
    .unwrap_err();
    assert!(err.contains("stopped"), "{err}");
    assert!(started.elapsed() < QUERY_BUDGET + Duration::from_secs(2));
}

#[test]
fn long_text_arrives_cut() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("t.db");
    make_db(
        &path,
        &format!(
            "CREATE TABLE t(v); INSERT INTO t VALUES ('{}');",
            "é".repeat(CELL_TEXT_CAP)
        ),
    );
    let rows = query(&open(&path).unwrap(), "SELECT v FROM t").unwrap();
    match &rows.rows[0][0] {
        Cell::Text { v, cut } => {
            assert!(*cut);
            assert!(v.len() <= CELL_TEXT_CAP);
        }
        other => panic!("{other:?}"),
    }
}

#[test]
fn a_damaged_file_says_so_plainly() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("bad.db");
    let mut bytes = SQLITE_MAGIC.to_vec();
    bytes.extend(std::iter::repeat(0xAB).take(4096));
    fs::write(&path, bytes).unwrap();
    let err = open(&path).err().unwrap();
    assert!(err.contains("encrypted or damaged"), "{err}");
}

#[test]
fn probe_sees_a_write_and_a_replaced_file() {
    let dir = tempfile::tempdir().unwrap();
    let path = orders(dir.path()).canonicalize().unwrap();
    let state = DataState::default();

    let first = state.probe(&path).unwrap();
    assert_eq!(state.probe(&path).unwrap().version, first.version);

    Connection::open(&path)
        .unwrap()
        .execute("INSERT INTO orders(status) VALUES ('new')", [])
        .unwrap();
    let after = state.probe(&path).unwrap();
    assert_ne!(after.version, first.version);
    assert!(!after.replaced);

    // migrate reset: the file is deleted and made again with another schema.
    fs::remove_file(&path).unwrap();
    make_db(
        &path,
        "CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT);",
    );
    assert!(state.probe(&path).unwrap().replaced);
    let names: Vec<String> = state
        .with(&path, tables)
        .unwrap()
        .into_iter()
        .map(|t| t.name)
        .collect();
    assert_eq!(names, vec!["customers"]);
}

#[test]
fn a_semicolon_in_a_string_or_comment_is_not_a_second_statement() {
    assert!(!has_second_statement("SELECT ';' AS x"));
    assert!(!has_second_statement("SELECT \"a;b\" FROM t"));
    assert!(!has_second_statement("SELECT 1 -- ; DROP TABLE t\n"));
    assert!(!has_second_statement("SELECT 1 /* ; DROP */"));
    assert!(!has_second_statement("SELECT 1;  \n"));
    assert!(has_second_statement("SELECT 1; DELETE FROM t"));
    assert!(has_second_statement("SELECT ';'; 'x'"));
}
