//! The `lotusbot_watch` action kind (ADR-0072): LotusBot tells the user when something outside
//! Lotus needs them, in its own words, with small tools to act on it.
//!
//! Four layers, each behind one small interface, so a new place to watch or a new tool never
//! touches the others:
//!
//! 1. [`signal::WatchSource`]: a place to watch (Slack first). Finds messages and says which are
//!    the user's to hear about; it also carries out what the user clicks.
//! 2. [`watcher::Watcher`]: fixed rules on a clock. What is new, what waits a little longer. It
//!    starts a run only when there is something to tell, so a quiet hour uses no model.
//! 3. [`writer::StoryWriter`]: one sealed, schema-bound model call. It writes words and picks
//!    tools; [`writer::compile`] checks every part and never loses a message.
//! 4. [`story::Story`]: the versioned contract the chat draws. Data only, never code or markup.
//!    [`desk::StoryDesk`] keeps what the user did with it, so each tool works once.
//!
//! [`reminder::Reminders`] tells a message again at a time the user promised or picked. It is a run
//! of the same action, so its story has the same tools.
//!
//! [`errand::Errand`] is something for another day, or for when something happens. It lives longer
//! than its story: [`errand_clock::ErrandClock`] tells it when its time comes, and a
//! [`lookout::Lookout`] says what happened elsewhere.

pub mod action;
pub mod desk;
pub mod errand;
pub mod errand_clock;
pub mod errand_words;
pub mod lookout;
pub mod reminder;
pub mod signal;
pub mod story;
pub mod watcher;
pub mod writer;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use action::WatchAction;
pub use desk::StoryDesk;
pub use errand::{Errand, ErrandAct, Errands};
pub use errand_clock::ErrandClock;
pub use lookout::Lookout;
pub use reminder::Reminders;
pub use signal::{Act, Signal, Verdict, WatchSource};
pub use story::Story;
pub use watcher::Watcher;

pub const KIND: &str = "lotusbot_watch";

fn yes() -> bool {
    true
}

/// `automation.action.config` for `lotusbot_watch`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WatchConfig {
    /// Source id → that source's own settings. A source not named here is off.
    pub sources: BTreeMap<String, Value>,
    /// Whether a story that needs the user also shows a slip in the corner of the window.
    #[serde(default = "yes")]
    pub slip: bool,
}

/// A new watch. Its trigger has no settings: the [`Watcher`] owns the clock.
pub fn new_watch(config: &WatchConfig) -> Result<crate::NewAutomation, String> {
    Ok(crate::NewAutomation {
        name: "LotusBot watch".into(),
        trigger: crate::Spec::new("watch", serde_json::json!({})),
        action: crate::Spec::new(KIND, serde_json::to_value(config).map_err(|e| e.to_string())?),
        outputs: vec![],
    })
}

/// `text` on at most `max` characters, trimmed, with `…` when it was longer.
pub(crate) fn cut(text: &str, max: usize) -> String {
    let text = text.trim();
    if text.chars().count() <= max {
        return text.to_string();
    }
    format!("{}…", text.chars().take(max.saturating_sub(1)).collect::<String>().trim_end())
}
