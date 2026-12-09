//! What the user tells the morning brief (#402, mockups/lotusbot-interactive.html): a thumb up or
//! down on a row, rows kept in view, and one "Tomorrow, focus on" line. Kept beside LotusBot's
//! Memory as `brief-feedback.json`. No model reads it except the brief's own writer, as notes.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use lotus_automation::morning_summary::BriefItem;
use serde::{Deserialize, Serialize};

/// Votes and kept rows past this many are refused: a cap, so the file never grows without end.
const MAX_KEYS: usize = 500;
pub const FOCUS_CHARS: usize = 300;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BriefFeedback {
    /// Item key → "up" or "down".
    #[serde(default)]
    pub votes: BTreeMap<String, String>,
    #[serde(default)]
    pub kept: BTreeSet<String>,
    #[serde(default)]
    pub focus: String,
}

fn file(folder: &Path) -> PathBuf {
    folder.join("brief-feedback.json")
}

pub fn load(folder: &Path) -> BriefFeedback {
    std::fs::read_to_string(file(folder)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save(folder: &Path, feedback: &BriefFeedback) -> Result<(), String> {
    std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(feedback).map_err(|e| e.to_string())?;
    crate::tasks_persist::atomic_write(file(folder), text.as_bytes()).map_err(|e| e.to_string())
}

/// `vote`: "up", "down", or None to clear it.
pub fn set_vote(folder: &Path, key: &str, vote: Option<&str>) -> Result<BriefFeedback, String> {
    let mut fb = load(folder);
    match vote {
        None => {
            fb.votes.remove(key);
        }
        Some(v @ ("up" | "down")) => {
            if !fb.votes.contains_key(key) && fb.votes.len() >= MAX_KEYS {
                return Err("too many brief votes; clear some first".into());
            }
            fb.votes.insert(key.to_string(), v.to_string());
        }
        Some(other) => return Err(format!("unknown vote: {other}")),
    }
    save(folder, &fb)?;
    Ok(fb)
}

pub fn set_kept(folder: &Path, key: &str, kept: bool) -> Result<BriefFeedback, String> {
    let mut fb = load(folder);
    if kept {
        if !fb.kept.contains(key) && fb.kept.len() >= MAX_KEYS {
            return Err("too many kept rows; unkeep some first".into());
        }
        fb.kept.insert(key.to_string());
    } else {
        fb.kept.remove(key);
    }
    save(folder, &fb)?;
    Ok(fb)
}

pub fn set_focus(folder: &Path, text: &str) -> Result<BriefFeedback, String> {
    let mut fb = load(folder);
    fb.focus = text.trim().chars().take(FOCUS_CHARS).collect();
    save(folder, &fb)?;
    Ok(fb)
}

/// The next brief's items without the ones the user hid, and the notes for its writer.
pub fn apply(feedback: &BriefFeedback, items: Vec<BriefItem>) -> (Vec<BriefItem>, Vec<String>) {
    let items: Vec<BriefItem> = items.into_iter().filter(|i| feedback.votes.get(&i.key).map(String::as_str) != Some("down")).collect();
    let mut notes = Vec::new();
    if !feedback.focus.is_empty() {
        notes.push(format!("Focus on: {}", feedback.focus));
    }
    let liked: Vec<String> = items
        .iter()
        .filter(|i| feedback.votes.get(&i.key).map(String::as_str) == Some("up"))
        .map(|i| format!("{} · {}", i.label, i.title))
        .collect();
    if !liked.is_empty() {
        notes.push(format!("Marked useful before: {}", liked.join("; ")));
    }
    (items, notes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lotus_automation::morning_summary::{Opens, Section};

    fn item(key: &str) -> BriefItem {
        BriefItem {
            key: key.into(),
            section: Section::Review,
            label: key.trim_start_matches("pr:").into(),
            title: "Fix login".into(),
            detail: "by dev-two".into(),
            since_ms: None,
            open: Opens { kind: "url".into(), target: "https://example.com".into(), workspace: None },
        }
    }

    #[test]
    fn a_hidden_item_leaves_the_next_brief_and_a_liked_one_becomes_a_note() {
        let dir = tempfile::tempdir().unwrap();
        set_vote(dir.path(), "pr:acme/acme-web#4", Some("down")).unwrap();
        set_vote(dir.path(), "pr:acme/acme-api#8", Some("up")).unwrap();
        set_focus(dir.path(), "  agents waiting for me  ").unwrap();
        let (items, notes) = apply(&load(dir.path()), vec![item("pr:acme/acme-web#4"), item("pr:acme/acme-api#8"), item("pr:acme/docs#1")]);
        assert_eq!(items.iter().map(|i| i.key.as_str()).collect::<Vec<_>>(), ["pr:acme/acme-api#8", "pr:acme/docs#1"]);
        assert_eq!(notes, ["Focus on: agents waiting for me", "Marked useful before: acme/acme-api#8 · Fix login"]);
        set_vote(dir.path(), "pr:acme/acme-web#4", None).unwrap();
        assert_eq!(apply(&load(dir.path()), vec![item("pr:acme/acme-web#4")]).0.len(), 1);
    }

    #[test]
    fn kept_rows_round_trip_and_bad_input_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(dir.path()), BriefFeedback::default());
        set_kept(dir.path(), "task:12", true).unwrap();
        assert!(load(dir.path()).kept.contains("task:12"));
        set_kept(dir.path(), "task:12", false).unwrap();
        assert!(load(dir.path()).kept.is_empty());
        assert!(set_vote(dir.path(), "x", Some("sideways")).is_err());
        assert_eq!(set_focus(dir.path(), &"é".repeat(400)).unwrap().focus.chars().count(), FOCUS_CHARS);
        assert!(apply(&BriefFeedback::default(), vec![]).1.is_empty());
    }
}
