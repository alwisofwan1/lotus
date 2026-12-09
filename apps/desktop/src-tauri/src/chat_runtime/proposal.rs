//! LotusBot proposes a change to its Soul or the User Profile (#389, ADR-0070 §2, §9). It cannot
//! write either file itself: the bridge refuses its Write/Edit to them. `lotus_propose_change` shows
//! the user a card with the old and new text in LotusBot's chat, and only a click on Apply writes the
//! file. A file edited in Settings while the card waited is never overwritten.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{json, Value};

use super::gate::Verdict;
use super::lotusbot::Kind;
use super::{memory, soul, ChatRuntime};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    Soul,
    Profile,
}

impl Target {
    fn parse(name: &str) -> Result<Self, String> {
        match name {
            "soul" => Ok(Self::Soul),
            "profile" => Ok(Self::Profile),
            other => Err(format!("target must be \"soul\" or \"profile\", not \"{other}\"")),
        }
    }

    /// The name Settings uses.
    fn label(self) -> &'static str {
        match self {
            Self::Soul => "Soul",
            Self::Profile => "About you",
        }
    }

    fn key(self) -> &'static str {
        match self {
            Self::Soul => "soul",
            Self::Profile => "profile",
        }
    }

    fn file(self) -> &'static str {
        match self {
            Self::Soul => "soul.md",
            Self::Profile => "profile.md",
        }
    }

    fn cap(self) -> usize {
        match self {
            Self::Soul => soul::CAP,
            Self::Profile => memory::PROFILE_CAP,
        }
    }

    /// The text as Settings shows it: the Soul without its name and avatar header.
    pub fn read(self, dir: &Path) -> String {
        match self {
            Self::Soul => soul::read(dir).body,
            Self::Profile => memory::read_profile(dir),
        }
    }

    /// Writes only the text: the Soul keeps its name and avatar.
    fn write(self, dir: &Path, text: &str) -> Result<(), String> {
        match self {
            Self::Soul => soul::write(dir, &soul::Soul { body: text.trim().to_string(), ..soul::read(dir) }),
            Self::Profile => memory::write_profile(dir, text),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposeRequest {
    /// The asking chat: only LotusBot's own thread may propose.
    pub caller_id: Option<String>,
    pub target: String,
    /// The whole new text of the file.
    pub text: String,
    /// What changes, in a few words.
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub reason: Option<String>,
}

fn answer(result: &str, message: String) -> Value {
    json!({ "result": result, "message": message })
}

impl ChatRuntime {
    /// `lotus_propose_change`: shows the card and waits for the click. Answers what happened, in words
    /// LotusBot can pass on.
    pub async fn propose_change(&self, req: ProposeRequest) -> Result<Value, String> {
        let caller = req.caller_id.clone().ok_or("Only LotusBot can propose a Soul or About you change.")?;
        if !matches!(self.lotusbot_lineage(&caller)?, Some((Kind::Bot, _))) {
            return Err("Only LotusBot itself can propose a Soul or About you change.".into());
        }
        let dir = self.lotusbot_dir(&caller)?;
        self.propose_in(&caller, &dir, req).await
    }

    fn lotusbot_dir(&self, thread_id: &str) -> Result<PathBuf, String> {
        let thread = self.inner.core.lock().store()?.thread(thread_id)?.ok_or("LotusBot's chat is gone")?;
        Ok(PathBuf::from(thread.cwd))
    }

    pub(super) async fn propose_in(&self, caller: &str, dir: &Path, req: ProposeRequest) -> Result<Value, String> {
        let target = Target::parse(&req.target)?;
        let after = req.text.trim().to_string();
        if after.len() > target.cap() {
            return Err(format!("The new {} is {} bytes; it must fit in {} bytes. Shorten it.", target.label(), after.len(), target.cap()));
        }
        if target == Target::Soul && after.starts_with("---") {
            return Err("Send only the Soul's text, without the --- header: its name and avatar are set in Settings.".into());
        }
        let before = target.read(dir);
        if after == before {
            return Ok(answer("unchanged", format!("The {} already says exactly this; nothing to propose.", target.label())));
        }
        let title = req.title.as_deref().map(str::trim).filter(|t| !t.is_empty()).map(String::from);
        let title = title.unwrap_or_else(|| format!("Change {}", target.label()));
        let reason = req.reason.as_deref().map(str::trim).filter(|r| !r.is_empty()).map(String::from);
        let fields = json!({
            "kind": "proposal", "target": target.key(), "toolName": format!("{} change", target.label()),
            "file": target.file(), "title": title, "reason": reason, "before": before, "after": after,
        });
        let (id, verdict) = self.wait_for_card(caller, fields).await?;
        let nothing = format!("{} did not change", target.label());
        let result = match &verdict {
            Verdict::Approved if target.read(dir) != before => {
                let why = format!("{} was edited in Settings after this was proposed", target.label());
                self.close_card(caller, &id, &verdict, Some(why.clone()));
                return Ok(answer(
                    "stale",
                    format!("{why}, so nothing changed: Apply never overwrites the user's own edit. Tell the user; propose again only if they still want it."),
                ));
            }
            Verdict::Approved => match target.write(dir, &after) {
                Ok(()) => answer(
                    "applied",
                    format!("The user applied it: {} now holds the new text, and it reaches you from the next message. Tell them in one line.", target.file()),
                ),
                Err(error) => {
                    self.close_card(caller, &id, &verdict, Some(format!("could not save: {error}")));
                    return Ok(answer("failed", format!("The user applied it, but saving failed ({error}); {nothing}. Tell the user.")));
                }
            },
            Verdict::Rejected { .. } => answer("kept", verdict.refusal(&nothing).unwrap_or_default()),
            Verdict::TimedOut => answer("timedOut", verdict.refusal(&nothing).unwrap_or_default()),
            Verdict::NoUi => answer("noUi", verdict.refusal(&nothing).unwrap_or_default()),
            Verdict::NotGated | Verdict::NotAllowed { .. } => unreachable!("a proposal card is always shown"),
        };
        self.close_card(caller, &id, &verdict, None);
        if verdict == Verdict::Approved {
            self.rail_changed();
        }
        Ok(result)
    }
}
