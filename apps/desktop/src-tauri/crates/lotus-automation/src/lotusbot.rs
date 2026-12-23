//! What automations post into LotusBot's chat (#385, ADR-0070 §6), and the port that does it.

use serde_json::Value;

use crate::registry::BoxFuture;

/// A structured card the chat draws in place of the text. A client that does not know it shows the text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LotusBotCard {
    /// The morning summary's brief (#388).
    Brief(Value),
    /// A told story with tools ([`crate::watch::Story`], ADR-0072).
    Story(Value),
}

impl LotusBotCard {
    /// Its field in the `thread/posted` event, and its value.
    pub fn into_field(self) -> (&'static str, Value) {
        match self {
            Self::Brief(value) => ("brief", value),
            Self::Story(value) => ("story", value),
        }
    }
}

/// A run's result posted into the LotusBot chat.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LotusBotPost {
    pub automation_id: String,
    pub automation_name: String,
    pub run_id: String,
    pub text: String,
    /// `None`: just `text`.
    pub card: Option<LotusBotCard>,
}

/// Posts into the LotusBot chat: the app's Chat runtime, which LotusBot reads with the user's next message.
pub trait LotusBotPoster: Send + Sync {
    fn post(&self, post: LotusBotPost) -> BoxFuture<Result<(), String>>;
}
