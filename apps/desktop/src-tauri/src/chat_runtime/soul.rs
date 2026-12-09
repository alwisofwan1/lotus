//! LotusBot's Soul (#383, ADR-0070 §1–4): the name, avatar and free text the user writes for it, kept
//! as `soul.md` in LotusBot's folder. The text reaches LotusBot with every message (never the session
//! prompt), below the core rules, cut at [`CAP`]. Chats LotusBot starts never get it.

use std::path::Path;

use serde::Serialize;
use serde_json::json;

use super::lotusbot::{self, Kind, DEFAULT_NAME};
use super::ChatRuntime;

const FILE: &str = "soul.md";
/// The most of the Soul's text that reaches LotusBot each message (ADR-0070 §3: about 4 KB).
pub const CAP: usize = 4096;
const NAME_MAX: usize = 40;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Soul {
    pub name: String,
    /// One emoji; none means the name's initial.
    pub avatar: Option<String>,
    pub body: String,
}

impl Default for Soul {
    fn default() -> Self {
        Self { name: DEFAULT_NAME.into(), avatar: None, body: String::new() }
    }
}

/// A missing or unreadable file is the default Soul: LotusBot still answers.
pub fn read(dir: &Path) -> Soul {
    std::fs::read_to_string(dir.join(FILE)).map(|text| parse(&text)).unwrap_or_default()
}

fn parse(text: &str) -> Soul {
    let mut soul = Soul::default();
    let Some(rest) = text.strip_prefix("---\n") else {
        soul.body = text.trim().to_string();
        return soul;
    };
    let Some((head, body)) = rest.split_once("\n---\n").or_else(|| rest.strip_suffix("\n---").map(|h| (h, ""))) else {
        soul.body = text.trim().to_string();
        return soul;
    };
    for line in head.lines() {
        match line.split_once(':').map(|(k, v)| (k.trim(), v.trim())) {
            Some(("name", v)) if !v.is_empty() => soul.name = v.to_string(),
            Some(("avatar", v)) if !v.is_empty() => soul.avatar = Some(v.to_string()),
            _ => {}
        }
    }
    soul.body = body.trim().to_string();
    soul
}

fn render(soul: &Soul) -> String {
    let avatar = soul.avatar.as_deref().map(|a| format!("avatar: {a}\n")).unwrap_or_default();
    format!("---\nname: {}\n{avatar}---\n{}\n", soul.name, soul.body.trim())
}

/// Checks and tidies what the user typed: a name of one line, an avatar of one emoji.
pub fn checked(name: &str, avatar: Option<&str>, body: &str) -> Result<Soul, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("The name cannot be empty.".into());
    }
    if name.contains(['\n', '\r', ':']) || name.chars().count() > NAME_MAX {
        return Err(format!("The name must be one line of at most {NAME_MAX} characters, without a colon."));
    }
    let avatar = avatar.map(str::trim).filter(|a| !a.is_empty());
    if let Some(a) = avatar {
        if a.chars().count() > 8 || a.chars().any(|c| c.is_alphanumeric() || c.is_whitespace()) {
            return Err("The avatar is one emoji, or empty for the name's initial.".into());
        }
    }
    Ok(Soul { name: name.to_string(), avatar: avatar.map(String::from), body: body.trim().to_string() })
}

pub fn write(dir: &Path, soul: &Soul) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("could not make LotusBot's folder: {e}"))?;
    std::fs::write(dir.join(FILE), render(soul)).map_err(|e| format!("could not save the Soul: {e}"))
}

/// The Soul's text as LotusBot gets it with a message, cut at [`CAP`] bytes; None when it is empty.
pub fn for_turn(soul: &Soul) -> Option<String> {
    super::memory::cut(&soul.body, CAP)
}

/// What Pocket and the desktop draw for LotusBot: the emoji, else the name's first letter in capitals.
pub fn avatar_text(soul: &Soul) -> String {
    soul.avatar.clone().unwrap_or_else(|| soul.name.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_else(|| "L".into()))
}

impl ChatRuntime {
    /// The Soul text for a message to `thread_id`: only LotusBot's own thread gets one.
    pub(super) fn soul_for(&self, thread_id: &str, dir: &Path) -> Option<String> {
        match self.lotusbot_lineage(thread_id) {
            Ok(Some((Kind::Bot, _))) => for_turn(&read(dir)),
            _ => None,
        }
    }

    /// Settings › LotusBot: what is saved, and how much of it reaches LotusBot.
    pub fn lotusbot_soul(&self) -> serde_json::Value {
        let soul = read(&lotusbot::folder());
        json!({ "soul": soul, "bytes": soul.body.trim().len(), "cap": CAP })
    }

    /// Saves the Soul and names LotusBot's thread after it, so the rail, the header, Pocket and the
    /// voice target follow. The next message carries the new text.
    pub fn save_lotusbot_soul(&self, name: &str, avatar: Option<&str>, body: &str) -> Result<serde_json::Value, String> {
        self.save_lotusbot_soul_in(&lotusbot::folder(), name, avatar, body)?;
        self.rail_changed();
        Ok(self.lotusbot_soul())
    }

    /// Renaming LotusBot's own thread (header, rail) renames LotusBot: the name lives in the Soul,
    /// so it goes there, with the Soul's rules, and the thread follows (#383). False for any other thread.
    pub(super) fn rename_lotusbot(&self, thread_id: &str, name: &str) -> Result<bool, String> {
        self.rename_lotusbot_in(&lotusbot::folder(), thread_id, name)
    }

    pub(super) fn rename_lotusbot_in(&self, dir: &Path, thread_id: &str, name: &str) -> Result<bool, String> {
        let is_bot = self.inner.core.lock().store()?.thread(thread_id)?.is_some_and(|t| t.role.as_deref() == Some(lotusbot::ROLE));
        if !is_bot {
            return Ok(false);
        }
        let soul = read(dir);
        self.save_lotusbot_soul_in(dir, name, soul.avatar.as_deref(), &soul.body)?;
        self.rail_changed();
        Ok(true)
    }

    pub(super) fn save_lotusbot_soul_in(&self, dir: &Path, name: &str, avatar: Option<&str>, body: &str) -> Result<Soul, String> {
        let soul = checked(name, avatar, body)?;
        write(dir, &soul)?;
        let bot = self.list_threads()?.into_iter().find(|t| t.role.as_deref() == Some(lotusbot::ROLE) && !t.archived);
        if let Some(bot) = bot {
            let mut core = self.inner.core.lock();
            let store = core.store()?;
            store.rename(&bot.id, &soul.name)?;
            store.set_agent_name(&bot.id, &soul.name)?;
        }
        Ok(soul)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_soul_round_trips_through_its_file_and_a_missing_file_is_the_default() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(read(dir.path()), Soul::default());
        let soul = checked(" Jarvis ", Some("🦉"), "Speak casually.\n\nShort replies.\n").unwrap();
        write(dir.path(), &soul).unwrap();
        assert_eq!(read(dir.path()), Soul { name: "Jarvis".into(), avatar: Some("🦉".into()), body: "Speak casually.\n\nShort replies.".into() });
        let plain = checked("LotusBot", None, "").unwrap();
        write(dir.path(), &plain).unwrap();
        assert_eq!(read(dir.path()), plain);
    }

    #[test]
    fn a_hand_written_file_without_a_header_is_all_body() {
        assert_eq!(parse("Be brief.\n"), Soul { body: "Be brief.".into(), ..Soul::default() });
        assert_eq!(parse("---\nname: Nara\n---"), Soul { name: "Nara".into(), ..Soul::default() });
    }

    #[test]
    fn the_avatar_is_the_emoji_or_the_names_initial() {
        assert_eq!(avatar_text(&Soul::default()), "L");
        assert_eq!(avatar_text(&Soul { name: "jarvis".into(), ..Soul::default() }), "J");
        assert_eq!(avatar_text(&Soul { avatar: Some("🦉".into()), ..Soul::default() }), "🦉");
    }

    #[test]
    fn the_name_and_avatar_are_checked() {
        assert!(checked("  ", None, "").is_err());
        assert!(checked("a\nb", None, "").is_err());
        assert!(checked("name: x", None, "").is_err());
        assert!(checked(&"x".repeat(41), None, "").is_err());
        assert!(checked("Jarvis", Some("J"), "").is_err());
        assert!(checked("Jarvis", Some("🤖"), "").is_ok());
        assert_eq!(checked("Jarvis", Some("  "), "").unwrap().avatar, None);
    }

    #[test]
    fn the_text_for_a_turn_is_cut_at_the_cap_on_a_character_boundary() {
        assert_eq!(for_turn(&Soul::default()), None);
        let long = Soul { body: "é".repeat(CAP), ..Soul::default() };
        let cut = for_turn(&long).unwrap();
        assert!(cut.len() <= CAP && cut.len() >= CAP - 1, "{}", cut.len());
        assert!(cut.chars().all(|c| c == 'é'));
    }
}
