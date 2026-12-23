//! What a watched place hands over, and what it can do for the user.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::registry::BoxFuture;

/// One message that may need the user. Everything here is fact from the source; the model only
/// ever refers to it by `key`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Signal {
    /// Stable across checks: how a later check knows it was told already.
    pub key: String,
    /// The [`WatchSource::id`] it came from.
    pub source: String,
    /// Messages with the same conversation and person that arrive together are told as one.
    pub conversation: String,
    pub person: String,
    /// `DM`, `#channel` or `group message`.
    pub place: String,
    pub text: String,
    pub link: String,
    pub at_ms: i64,
    /// What the source needs to act on it. Opaque to everyone else, and never sent to the UI.
    pub target: Value,
}

/// What a source says about a signal that is new.
#[derive(Debug, Clone, PartialEq)]
pub enum Verdict {
    Tell(Signal),
    /// Somebody else may still take it, or the talk is still going: ask again at the next check.
    Wait,
    /// Not the user's to hear about: already answered, a bot, or another automation has it.
    Drop(String),
}

/// What the user can do on a signal with one click. Always the user's click, never the model's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Act {
    Reply { text: String },
    React { emoji: crate::watch::story::Emoji },
}

/// A place LotusBot watches. A new one is one implementation handed to the
/// [`crate::watch::Watcher`]; nothing else changes.
pub trait WatchSource: Send + Sync {
    /// Its key in [`crate::watch::WatchConfig::sources`], e.g. `slack`.
    fn id(&self) -> &'static str;

    /// Messages since `since_ms` that `settings` asks for. May repeat ones found before.
    fn find(&self, settings: &Value, since_ms: i64) -> BoxFuture<Result<Vec<Signal>, String>>;

    /// One verdict for each of `new`, in order. Called only when there are some, so it may cost
    /// more calls than [`find`](Self::find).
    fn judge(&self, new: Vec<Signal>, now_ms: i64) -> BoxFuture<Result<Vec<Verdict>, String>>;

    /// When the user first wrote in `signal`'s talk after `since_ms`; `None`: not since.
    fn wrote_since(&self, signal: &Signal, since_ms: i64) -> BoxFuture<Result<Option<i64>, String>>;

    /// Carries out the user's click on `signal`.
    fn act(&self, signal: &Signal, act: Act) -> BoxFuture<Result<(), String>>;
}
