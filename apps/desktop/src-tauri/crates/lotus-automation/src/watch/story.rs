//! The story contract: what LotusBot tells, as data. Rust writes it, `src/modules/chat/domain/story`
//! reads it, and `tests/fixtures/story.json` is checked by both sides.
//!
//! To add a tool: a [`Block`] variant here, a field in [`crate::watch::writer`], and one component
//! in the chat's block registry. A client that does not know a block skips it and still shows the
//! words, so [`VERSION`] changes only when an existing field changes its meaning.

use serde::{Deserialize, Serialize};

use super::errand::NudgeKind;
use super::signal::Signal;

pub const VERSION: u32 = 1;

/// The language LotusBot's words are in, so the UI's own small words match them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Lang {
    #[default]
    En,
    Id,
}

/// The reactions LotusBot may offer. A closed set, so a name always exists in the source.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Emoji {
    Thanks,
    ThumbsUp,
    Party,
    Heart,
    Eyes,
    Done,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Story {
    pub version: u32,
    pub at: i64,
    pub lang: Lang,
    /// One or two sentences for the corner slip.
    pub lead: String,
    pub needs_you: usize,
    /// Messages past the cap that are only counted.
    pub more: usize,
    /// It tells again what the user asked to be reminded of, not something new.
    #[serde(default)]
    pub reminder: bool,
    pub signals: Vec<SignalView>,
    pub parts: Vec<Part>,
}

/// The original message behind a part, as the user may see it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalView {
    pub key: String,
    pub source: String,
    pub person: String,
    pub place: String,
    pub quote: String,
    pub link: String,
    pub at_ms: i64,
}

impl From<&Signal> for SignalView {
    fn from(s: &Signal) -> Self {
        Self {
            key: s.key.clone(),
            source: s.source.clone(),
            person: s.person.clone(),
            place: s.place.clone(),
            quote: s.text.clone(),
            link: s.link.clone(),
            at_ms: s.at_ms,
        }
    }
}

/// One paragraph and the tools under it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    /// The signal it is about; `None` for the closing round-up.
    pub signal: Option<String>,
    pub text: String,
    pub blocks: Vec<Block>,
    /// For a later reminder; the chat does not draw it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follow_up: Option<FollowUp>,
}

/// What a reminder needs to know, written with the story so that reminding needs no model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FollowUp {
    /// What the user would do, to stand after "you would …". May be empty.
    pub about: String,
    /// How it may have gone, each with the news to send.
    pub results: Vec<Choice>,
    /// The news to send when the time has passed. May be empty.
    pub late: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Block {
    /// A time rail from the message to its deadline.
    Deadline { from_ms: i64, due_ms: i64 },
    /// Ready answers with an editable draft. `ask`: a question of its own; then no answer is picked yet.
    Reply {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ask: Option<String>,
        choices: Vec<Choice>,
    },
    /// Times the other person offered.
    Slots { options: Vec<Slot> },
    /// A task to keep. `tell`: a draft that lets the person know it is noted.
    Task { title: String, detail: String, tell: String },
    /// News that needs no answer, each with an optional one-tap emoji.
    Cheer { rows: Vec<CheerRow> },
    /// Something LotusBot keeps in mind; the chat reads how it stands now by its id. `told`: this
    /// story is that reminder, so it offers what to do next.
    Errand {
        errand: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        told: Option<NudgeKind>,
    },
    /// Somebody asks to move a kept errand to another day. The user decides.
    Move { errand: String, from_ms: i64, at_ms: i64, all_day: bool },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    pub label: String,
    pub casual: String,
    pub formal: String,
    /// What the rail's mark says when this is picked.
    pub mark: String,
    /// When the user would do it: where the mark stands, and when to remind them. `None`: now.
    pub at_ms: Option<i64>,
    /// The answer is no: the rail empties.
    pub declines: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Slot {
    pub title: String,
    pub note: String,
    pub draft: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CheerRow {
    pub signal: String,
    pub text: String,
    pub emoji: Option<Emoji>,
}

impl Choice {
    /// One draft, no time, one tone.
    pub fn plain(label: &str, draft: &str) -> Self {
        Self { label: label.into(), casual: draft.into(), formal: draft.into(), mark: String::new(), at_ms: None, declines: false }
    }
}

impl Story {
    /// Without the errands in `ids`: a story must not promise a day that is not kept.
    pub(super) fn drop_errands(&mut self, ids: &[String]) {
        for part in &mut self.parts {
            part.blocks.retain(|b| !matches!(b, Block::Errand { errand, .. } if ids.contains(errand)));
        }
    }

    /// The story as text: what LotusBot reads on its next turn, and what a client that cannot draw
    /// it shows. Holds the original messages, so LotusBot can answer questions about them.
    pub fn text(&self) -> String {
        let mut out = Vec::new();
        for part in &self.parts {
            out.push(part.text.clone());
            if let Some(s) = part.signal.as_ref().and_then(|key| self.signals.iter().find(|s| &s.key == key)) {
                let quote: Vec<String> = s.quote.lines().map(|l| format!("> {l}")).collect();
                out.push(format!("{}\n>\n> {}, {} · {}", quote.join("\n"), s.person, s.place, s.link));
            }
            for block in &part.blocks {
                if let Block::Cheer { rows } = block {
                    out.push(rows.iter().map(|r| format!("- {}", r.text)).collect::<Vec<_>>().join("\n"));
                }
            }
        }
        if self.more > 0 {
            out.push(format!("(+{} more)", self.more));
        }
        out.join("\n\n")
    }
}
