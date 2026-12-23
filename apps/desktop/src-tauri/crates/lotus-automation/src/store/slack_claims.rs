//! Whether a PR review automation took a Slack message, from what it recorded (ADR-0072).

use rusqlite::{params, OptionalExtension};

use super::Store;
use crate::error::Result;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SlackClaim {
    /// When the automation first handled the message; `None`: not yet.
    pub seen_ms: Option<i64>,
    /// It started a review from it, joined one, or will try again.
    pub taken: bool,
}

impl Store {
    pub fn slack_review_claim(&self, automation_id: &str, channel: &str, ts: &str) -> Result<SlackClaim> {
        let conn = self.conn();
        let seen_ms = conn
            .query_row(
                "SELECT at_ms FROM trigger_seen WHERE automation_id = ?1 AND key = ?2",
                params![automation_id, format!("{channel}:{ts}")],
                |r| r.get(0),
            )
            .optional()?;
        let taken = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM runs WHERE automation_id = ?1
                 AND json_extract(payload_json, '$.slack.channel') = ?2 AND json_extract(payload_json, '$.slack.message_ts') = ?3)
              OR EXISTS (SELECT 1 FROM run_slack_threads t JOIN runs r ON r.id = t.run_id
                 WHERE r.automation_id = ?1 AND t.channel = ?2 AND json_extract(t.context_json, '$.message_ts') = ?3)
              OR EXISTS (SELECT 1 FROM slack_retries WHERE automation_id = ?1 AND channel = ?2 AND message_ts = ?3)",
            params![automation_id, channel, ts],
            |r| r.get(0),
        )?;
        Ok(SlackClaim { seen_ms, taken })
    }
}
