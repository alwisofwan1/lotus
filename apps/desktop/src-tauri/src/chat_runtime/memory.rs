//! LotusBot's User Profile and Memory (#386, ADR-0070 §2–3, §14). Both are markdown in LotusBot's
//! folder: `profile.md`, written only by the user in Settings, and `memory/`, an index
//! (`MEMORY.md`, one line per note) plus one file per note, written by LotusBot with Write/Edit and
//! read, fixed or deleted by the user in Settings. The Profile and the index reach LotusBot with every
//! message, each cut at its cap; a note is read only when LotusBot opens it. The whole of Memory is
//! capped (`lotusbot.memoryCapKb`, default 8 KB): the bridge refuses a write that would pass it.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::{json, Value};

use super::lotusbot::{self, Kind};
use super::ChatRuntime;

const PROFILE_FILE: &str = "profile.md";
const DIR: &str = "memory";
pub const INDEX: &str = "MEMORY";
/// The most of the Profile that reaches LotusBot each message (ADR-0070 §3: about 4 KB).
pub const PROFILE_CAP: usize = 4096;
/// The most of the index that reaches LotusBot each message: it is meant to stay small.
pub const INDEX_CAP: usize = 2048;
pub const DEFAULT_CAP_KB: u64 = 8;
const SUMMARY_MAX: usize = 160;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    /// The file name without `.md`; `MEMORY` is the index.
    pub name: String,
    pub index: bool,
    /// Its first line of text, for the list.
    pub summary: String,
    pub text: String,
    pub bytes: usize,
    pub modified_ms: i64,
}

fn memory_dir(dir: &Path) -> PathBuf {
    dir.join(DIR)
}

/// `text` cut at `cap` bytes on a character boundary; None when it is empty.
pub fn cut(text: &str, cap: usize) -> Option<String> {
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    let mut end = text.len().min(cap);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    Some(text[..end].to_string())
}

pub fn read_profile(dir: &Path) -> String {
    std::fs::read_to_string(dir.join(PROFILE_FILE)).map(|t| t.trim().to_string()).unwrap_or_default()
}

pub fn write_profile(dir: &Path, text: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("could not make LotusBot's folder: {e}"))?;
    let text = text.trim();
    let body = if text.is_empty() { String::new() } else { format!("{text}\n") };
    std::fs::write(dir.join(PROFILE_FILE), body).map_err(|e| format!("could not save About you: {e}"))
}

/// The cap Settings › LotusBot picked, in bytes.
pub fn cap_bytes(settings: &Value) -> usize {
    let kb = settings.pointer("/lotusbot/memoryCapKb").and_then(Value::as_u64).filter(|kb| *kb > 0).unwrap_or(DEFAULT_CAP_KB);
    (kb as usize) * 1024
}

/// Bytes of every file under `memory/`, the way the bridge counts them for the cap.
pub fn used(dir: &Path) -> usize {
    fn walk(path: &Path) -> usize {
        let Ok(entries) = std::fs::read_dir(path) else { return 0 };
        entries
            .flatten()
            .map(|entry| match entry.file_type() {
                Ok(kind) if kind.is_dir() => walk(&entry.path()),
                Ok(kind) if kind.is_file() => entry.metadata().map(|m| m.len() as usize).unwrap_or(0),
                _ => 0,
            })
            .sum()
    }
    walk(&memory_dir(dir))
}

/// The line the list shows: a header's `description:` when the note has one (Claude writes notes
/// with a `---` header), else its first line of text.
fn summary(text: &str) -> String {
    let mut body = text;
    let mut described = None;
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some((head, after)) = rest.split_once("\n---") {
            described = head.lines().find_map(|l| l.trim().strip_prefix("description:")).map(str::trim).filter(|d| !d.is_empty());
            body = after;
        }
    }
    let line = described.unwrap_or_else(|| {
        body.lines()
            .map(|l| l.trim().trim_start_matches(['#', '-', '*', '>']).trim())
            .find(|l| !l.is_empty() && *l != "---")
            .unwrap_or("")
    });
    let line = line.replace("**", "");
    match line.char_indices().nth(SUMMARY_MAX) {
        Some((at, _)) => format!("{}…", &line[..at]),
        None => line,
    }
}

/// The index first, then the notes, newest first. Only `.md` files directly in `memory/` are listed.
pub fn notes(dir: &Path) -> Vec<Note> {
    let Ok(entries) = std::fs::read_dir(memory_dir(dir)) else { return Vec::new() };
    let mut notes: Vec<Note> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let name = path.file_name()?.to_str()?.strip_suffix(".md")?.to_string();
            let meta = entry.metadata().ok().filter(|m| m.is_file())?;
            let text = std::fs::read_to_string(&path).ok()?;
            let modified_ms = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as i64);
            Some(Note { index: name == INDEX, summary: summary(&text), bytes: text.len(), text, name, modified_ms })
        })
        .collect();
    notes.sort_by(|a, b| b.index.cmp(&a.index).then(b.modified_ms.cmp(&a.modified_ms)).then(a.name.cmp(&b.name)));
    notes
}

/// A note's name as the user may give it: letters, digits, `-`, `_` and `.`, no path.
fn note_path(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let name = name.trim();
    let ok = !name.is_empty()
        && name.len() <= 80
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if !ok {
        return Err("A note's name is letters, digits, '-', '_' or '.', at most 80.".into());
    }
    Ok(memory_dir(dir).join(format!("{name}.md")))
}

/// The user's edit in Settings. It is not held to the cap: the user decides what stays.
pub fn save_note(dir: &Path, name: &str, text: &str) -> Result<(), String> {
    let path = note_path(dir, name)?;
    std::fs::create_dir_all(memory_dir(dir)).map_err(|e| format!("could not make the memory folder: {e}"))?;
    std::fs::write(path, format!("{}\n", text.trim())).map_err(|e| format!("could not save the note: {e}"))
}

/// Deletes a note and its lines in the index, so LotusBot does not look for a file that is gone.
pub fn delete_note(dir: &Path, name: &str) -> Result<(), String> {
    if name.trim() == INDEX {
        return Err("The index cannot be deleted; edit it instead.".into());
    }
    let path = note_path(dir, name)?;
    match std::fs::remove_file(&path) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("could not delete the note: {e}")),
    }
    let index = memory_dir(dir).join(format!("{INDEX}.md"));
    if let Ok(text) = std::fs::read_to_string(&index) {
        let file = format!("{}.md", name.trim());
        let kept: Vec<&str> = text.lines().filter(|line| !mentions(line, &file)).collect();
        if kept.len() != text.lines().count() {
            let body = kept.join("\n");
            std::fs::write(&index, if body.trim().is_empty() { String::new() } else { format!("{}\n", body.trim_end()) })
                .map_err(|e| format!("could not update the index: {e}"))?;
        }
    }
    Ok(())
}

/// Whether an index line points at `file` (`acme.md`), not at `old-acme.md`.
fn mentions(line: &str, file: &str) -> bool {
    line.match_indices(file).any(|(at, _)| {
        let before = line[..at].chars().next_back();
        !matches!(before, Some(c) if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    })
}

/// What LotusBot gets with each message besides the Soul: the Profile and the Memory index.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct TurnContext {
    pub profile: Option<String>,
    pub memory_index: Option<String>,
    pub memory_cap: Option<usize>,
}

/// The index as LotusBot gets it: whole lines up to [`INDEX_CAP`], and when lines are left out, a last
/// line that says so, so LotusBot knows notes exist that it cannot see and shortens the index.
fn index_for_turn(index: &str) -> Option<String> {
    let index = index.trim();
    if index.is_empty() {
        return None;
    }
    if index.len() <= INDEX_CAP {
        return Some(index.to_string());
    }
    let lines: Vec<&str> = index.lines().collect();
    let mut kept = String::new();
    let mut shown = 0;
    for line in &lines {
        // Room for the closing note (under 200 bytes).
        if kept.len() + line.len() + 1 > INDEX_CAP - 200 {
            break;
        }
        kept.push_str(line);
        kept.push('\n');
        shown += 1;
    }
    let left = lines.len() - shown;
    Some(format!(
        "{kept}… {left} more index lines are not shown: the index passed {} KB. Shorten its lines or merge notes now.",
        INDEX_CAP / 1024
    ))
}

pub fn for_turn(dir: &Path, settings: &Value) -> TurnContext {
    let path = memory_dir(dir).join(format!("{INDEX}.md"));
    // An empty index from the first message on, so LotusBot's first Read or Edit of it finds a file.
    if !path.exists() && std::fs::create_dir_all(memory_dir(dir)).is_ok() {
        let _ = std::fs::write(&path, "");
    }
    let index = std::fs::read_to_string(&path).unwrap_or_default();
    TurnContext {
        profile: cut(&read_profile(dir), PROFILE_CAP),
        memory_index: index_for_turn(&index),
        memory_cap: Some(cap_bytes(settings)),
    }
}

impl ChatRuntime {
    /// The Profile and Memory index for a message to `thread_id`: only LotusBot's own thread gets them.
    pub(super) fn memory_for(&self, thread_id: &str, dir: &Path, settings: &Value) -> TurnContext {
        match self.lotusbot_lineage(thread_id) {
            Ok(Some((Kind::Bot, _))) => for_turn(dir, settings),
            _ => TurnContext::default(),
        }
    }
}

/// Settings › LotusBot › About you.
pub fn profile_view(dir: &Path) -> Value {
    let text = read_profile(dir);
    json!({ "text": text, "bytes": text.len(), "cap": PROFILE_CAP })
}

/// Settings › LotusBot › Memory: every note, how full Memory is, and the cap.
pub fn memory_view(dir: &Path, settings: &Value) -> Value {
    json!({ "notes": notes(dir), "used": used(dir), "cap": cap_bytes(settings) })
}

pub fn lotusbot_profile() -> Value {
    profile_view(&lotusbot::folder())
}

pub fn save_lotusbot_profile(text: &str) -> Result<Value, String> {
    let dir = lotusbot::folder();
    write_profile(&dir, text)?;
    Ok(profile_view(&dir))
}

pub fn lotusbot_memory() -> Value {
    memory_view(&lotusbot::folder(), &crate::settings::get_settings())
}

pub fn save_lotusbot_note(name: &str, text: &str) -> Result<Value, String> {
    save_note(&lotusbot::folder(), name, text)?;
    Ok(lotusbot_memory())
}

pub fn delete_lotusbot_note(name: &str) -> Result<Value, String> {
    delete_note(&lotusbot::folder(), name)?;
    Ok(lotusbot_memory())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_profile_round_trips_and_reaches_a_turn_cut_at_its_cap() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(for_turn(dir.path(), &json!({})), TurnContext { memory_cap: Some(8192), ..Default::default() });
        assert!(memory_dir(dir.path()).join("MEMORY.md").exists(), "an empty index waits for LotusBot's first read");
        write_profile(dir.path(), "  Developer on Orbit.\n").unwrap();
        assert_eq!(read_profile(dir.path()), "Developer on Orbit.");
        write_profile(dir.path(), &"é".repeat(PROFILE_CAP)).unwrap();
        let cut = for_turn(dir.path(), &json!({})).profile.unwrap();
        assert!(cut.len() <= PROFILE_CAP && cut.len() >= PROFILE_CAP - 1, "cut on a char boundary");
    }

    #[test]
    fn only_the_index_reaches_a_turn_and_the_cap_follows_settings() {
        let dir = tempfile::tempdir().unwrap();
        save_note(dir.path(), "MEMORY", "- acme.md — tests need the sandbox off").unwrap();
        save_note(dir.path(), "acme", "Tests need the sandbox off.\nStaging deploys from main.").unwrap();
        let turn = for_turn(dir.path(), &json!({ "lotusbot": { "memoryCapKb": 16 } }));
        assert_eq!(turn.memory_index.as_deref(), Some("- acme.md — tests need the sandbox off"));
        assert_eq!(turn.memory_cap, Some(16 * 1024));
        let long: Vec<String> = (0..60).map(|i| format!("- note-{i:02}.md — a line about something worth keeping")).collect();
        save_note(dir.path(), "MEMORY", &long.join("\n")).unwrap();
        let sent = for_turn(dir.path(), &json!({})).memory_index.unwrap();
        assert!(sent.len() <= INDEX_CAP, "{} bytes", sent.len());
        assert!(sent.starts_with("- note-00.md"), "whole lines, from the top");
        let shown = sent.lines().filter(|l| l.starts_with("- note-")).count();
        assert!(sent.ends_with(&format!("… {} more index lines are not shown: the index passed 2 KB. Shorten its lines or merge notes now.", 60 - shown)));
    }

    #[test]
    fn notes_list_the_index_first_and_count_every_byte() {
        let dir = tempfile::tempdir().unwrap();
        save_note(dir.path(), "acme", "# Acme\nTests need the sandbox off.").unwrap();
        save_note(dir.path(), "MEMORY", "- acme.md — sandbox").unwrap();
        std::fs::write(memory_dir(dir.path()).join("scratch.txt"), "12345").unwrap();
        let listed = notes(dir.path());
        assert_eq!(listed.iter().map(|n| (n.name.as_str(), n.index)).collect::<Vec<_>>(), [("MEMORY", true), ("acme", false)]);
        assert_eq!(listed[1].summary, "Acme");
        assert_eq!(used(dir.path()), listed.iter().map(|n| n.bytes).sum::<usize>() + 5, "the cap counts files that are not notes too");
        save_note(dir.path(), "habits", "---\nname: habits\ndescription: Reviews PRs before 10:00\nmetadata:\n  type: user\n---\n\n**How:** oldest first.").unwrap();
        save_note(dir.path(), "plain", "---\nname: plain\n---\n\n**How:** oldest first.").unwrap();
        let by_name = |n: &str| notes(dir.path()).into_iter().find(|x| x.name == n).unwrap().summary;
        assert_eq!(by_name("habits"), "Reviews PRs before 10:00", "the header's description, not `name:`");
        assert_eq!(by_name("plain"), "How: oldest first.");
    }

    #[test]
    fn deleting_a_note_drops_its_index_line_but_not_a_similar_one() {
        let dir = tempfile::tempdir().unwrap();
        save_note(dir.path(), "acme", "A").unwrap();
        save_note(dir.path(), "old-acme", "B").unwrap();
        save_note(dir.path(), "MEMORY", "- acme.md — one\n- old-acme.md — two\n- [Acme](acme.md) — three").unwrap();
        delete_note(dir.path(), "acme").unwrap();
        assert!(!memory_dir(dir.path()).join("acme.md").exists());
        let index = std::fs::read_to_string(memory_dir(dir.path()).join("MEMORY.md")).unwrap();
        assert_eq!(index, "- old-acme.md — two\n");
        assert!(delete_note(dir.path(), "MEMORY").is_err(), "the index stays");
        assert!(delete_note(dir.path(), "../profile").is_err(), "no path outside memory/");
        assert!(save_note(dir.path(), "a/b", "x").is_err());
    }
}
