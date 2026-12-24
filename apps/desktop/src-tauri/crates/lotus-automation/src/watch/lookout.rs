//! Waiting for something to happen, such as a pull request being merged.

use serde::{Deserialize, Serialize};

use crate::registry::BoxFuture;

/// How long LotusBot waits before it says that it did not happen, and stops.
pub const WAIT_DAYS: i64 = 14;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Happening {
    Merged,
    /// Every check on the newest commit has finished.
    Checks,
    /// Somebody other than the user wrote.
    Reply,
}

/// What an errand waits for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wait {
    /// The [`Lookout::id`] that can tell.
    pub source: String,
    pub happening: Happening,
    /// Its exact name there, e.g. `acme/acme-web#412`.
    pub target: String,
    /// Its own title there.
    pub name: String,
    pub link: String,
    pub until_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum News {
    /// `checks`: whether all passed; `None`: there are none, or they still run.
    Merged { by: String, checks: Option<bool> },
    /// Closed and not merged, so it will not happen.
    Closed,
    Checks { failed: Vec<String> },
    Reply { person: String, text: String },
    /// Not seen until [`Wait::until_ms`].
    Expired,
}

/// `ms` as GitHub and most APIs write a time: `2026-12-01T09:30:00Z`.
pub fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms).unwrap_or_default().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

/// A place where things happen. A new one is one implementation handed to the
/// [`ErrandClock`](super::errand_clock::ErrandClock).
pub trait Lookout: Send + Sync {
    /// Its key in [`Wait::source`], e.g. `github`.
    fn id(&self) -> &'static str;

    /// What happened to `wait` since `since_ms`; `None`: nothing yet.
    fn look(&self, wait: &Wait, since_ms: i64) -> BoxFuture<Result<Option<News>, String>>;
}
