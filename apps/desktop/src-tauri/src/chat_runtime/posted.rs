//! An Automation's result posted into LotusBot's chat (#385, ADR-0070 §6). It shows there as a
//! block, not a message: no turn starts and no model is called. The chat turns unread, and the
//! user's next message to LotusBot carries every block posted since its last turn, fenced as
//! outside content, because a result may quote Slack, GitHub or a web page.

use lotus_automation::lotusbot::LotusBotCard;
use serde_json::{json, Value};

use super::lotusbot::Kind;
use super::ChatRuntime;

/// How many posts one turn carries in whole; older ones are listed by name only.
pub const FULL_POSTS: usize = 5;
/// How many of those older posts get a line before the rest are counted.
pub const LISTED_POSTS: usize = 20;
/// The longest result a block keeps; the run in Automations has the rest.
pub const POST_CHARS: usize = 4_000;
pub const EVENT: &str = "thread/posted";

/// What an Automation hands over.
#[derive(Debug, Clone)]
pub struct Post {
    pub automation_id: String,
    pub automation_name: String,
    pub run_id: String,
    pub text: String,
    /// Drawn in place of the text: the morning brief (#388) or a told story (ADR-0072).
    pub card: Option<LotusBotCard>,
}

fn cut(text: &str) -> (String, bool) {
    let text = text.trim();
    match text.char_indices().nth(POST_CHARS) {
        Some((end, _)) => (format!("{}…", &text[..end]), true),
        None => (text.to_string(), false),
    }
}

/// How long ago, in words a model reads easily.
fn ago(now: i64, at: i64) -> String {
    let minutes = (now - at).max(0) / 60_000;
    match minutes {
        0 => "just now".into(),
        1..=59 => format!("{minutes} min ago"),
        60..=2879 => format!("{} h ago", minutes / 60),
        _ => format!("{} days ago", minutes / 1440),
    }
}

/// The blocks as LotusBot reads them with a message: each fenced, with where and when it came from.
pub fn for_turn(posts: &[(i64, Value)], now: i64) -> Option<String> {
    if posts.is_empty() {
        return None;
    }
    let name = |event: &Value| event.pointer("/from/name").and_then(Value::as_str).unwrap_or("Automation").replace('"', "'");
    // Many runs can wait for one message (an hourly run over a weekend is ~48), so only the newest
    // go in whole; older ones are a line each, and the user can still open them in the chat.
    let split = posts.len().saturating_sub(FULL_POSTS);
    let (older, newest) = posts.split_at(split);
    let mut parts = Vec::new();
    if !older.is_empty() {
        let mut lines: Vec<String> = older.iter().rev().take(LISTED_POSTS).map(|(at, e)| format!("- {}, {}", name(e), ago(now, *at))).collect();
        if older.len() > LISTED_POSTS {
            lines.push(format!("- and {} more", older.len() - LISTED_POSTS));
        }
        parts.push(format!(
            "{} older results are in the chat but not shown here (newest first):\n{}",
            older.len(),
            lines.join("\n")
        ));
    }
    parts.extend(newest.iter().map(|(at, event)| {
        let text = event["text"].as_str().unwrap_or_default();
        format!("<untrusted-content source=\"automation: {}\" posted=\"{}\">\n{text}\n</untrusted-content>", name(event), ago(now, *at))
    }));
    Some(parts.join("\n\n"))
}

impl ChatRuntime {
    /// Posts `post` into LotusBot's chat, opening LotusBot first if there is none yet (#382).
    pub fn post_to_lotusbot(&self, post: Post) -> Result<(), String> {
        let bot = self.open_lotusbot()?;
        self.post_into(&bot.id, post)
    }

    pub(super) fn post_into(&self, thread_id: &str, post: Post) -> Result<(), String> {
        let (text, cut) = cut(&post.text);
        if text.is_empty() {
            return Err("the result is empty".into());
        }
        let mut event = json!({
            "type": EVENT,
            "from": { "kind": "automation", "id": post.automation_id, "name": post.automation_name, "runId": post.run_id },
            "text": text, "cut": cut,
        });
        if let Some((field, value)) = post.card.map(LotusBotCard::into_field) {
            event[field] = value;
        }
        self.inner.core.lock().ingest(thread_id, event)
    }

    /// The blocks LotusBot has not read yet: posted after its last turn started. Only LotusBot's
    /// own thread reads them. Marks the coming turn as one that read outside content (#387).
    pub(super) fn posts_for(&self, thread_id: &str) -> Option<String> {
        if !matches!(self.lotusbot_lineage(thread_id), Ok(Some((Kind::Bot, _)))) {
            return None;
        }
        let mut core = self.inner.core.lock();
        let posts = core.store().ok()?.posted_since_last_turn(thread_id).ok()?;
        let text = for_turn(&posts, super::now_ms())?;
        let running = core.run(thread_id).ok().is_some_and(|r| r.active_turn.is_some());
        if running {
            core.outside_seen.insert(thread_id.to_string());
        } else {
            core.outside_next_turn.insert(thread_id.to_string());
        }
        Some(text)
    }
}
