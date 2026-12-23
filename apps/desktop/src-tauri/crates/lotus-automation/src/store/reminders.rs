//! When LotusBot tells the user of a message again (ADR-0072).

use rusqlite::{params, Row};
use serde::Serialize;

use super::Store;
use crate::error::Result;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReminderState {
    Waiting,
    Told,
    /// The user wrote to the person before the time came, so LotusBot stayed quiet.
    Answered,
    Cancelled,
}

impl ReminderState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Told => "told",
            Self::Answered => "answered",
            Self::Cancelled => "cancelled",
        }
    }

    fn parse(text: &str) -> Self {
        match text {
            "waiting" => Self::Waiting,
            "told" => Self::Told,
            "answered" => Self::Answered,
            _ => Self::Cancelled,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reminder {
    /// The run whose story holds the message.
    pub run_id: String,
    pub signal: String,
    pub at_ms: i64,
    /// When the user asked for it.
    pub set_ms: i64,
    pub state: ReminderState,
    /// With `Answered`: when the user wrote.
    pub wrote_ms: Option<i64>,
}

const SELECT: &str = "SELECT run_id, signal, at_ms, set_ms, state, wrote_ms FROM reminders";

fn row(r: &Row) -> rusqlite::Result<Reminder> {
    let state: String = r.get(4)?;
    Ok(Reminder { run_id: r.get(0)?, signal: r.get(1)?, at_ms: r.get(2)?, set_ms: r.get(3)?, state: ReminderState::parse(&state), wrote_ms: r.get(5)? })
}

impl Store {
    /// Sets the message's reminder, in place of any it had.
    pub fn set_reminder(&self, run_id: &str, signal: &str, at_ms: i64, now_ms: i64) -> Result<()> {
        self.conn().execute(
            "INSERT OR REPLACE INTO reminders (run_id, signal, at_ms, set_ms, state) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![run_id, signal, at_ms, now_ms, ReminderState::Waiting.as_str()],
        )?;
        Ok(())
    }

    /// Ends a waiting reminder. `false`: it was not waiting.
    pub fn settle_reminder(&self, run_id: &str, signal: &str, state: ReminderState, wrote_ms: Option<i64>) -> Result<bool> {
        let changed = self.conn().execute(
            "UPDATE reminders SET state = ?3, wrote_ms = ?4 WHERE run_id = ?1 AND signal = ?2 AND state = ?5",
            params![run_id, signal, state.as_str(), wrote_ms, ReminderState::Waiting.as_str()],
        )?;
        Ok(changed == 1)
    }

    /// Removes a waiting reminder without a trace.
    pub fn drop_reminder(&self, run_id: &str, signal: &str) -> Result<()> {
        self.conn().execute(
            "DELETE FROM reminders WHERE run_id = ?1 AND signal = ?2 AND state = ?3",
            params![run_id, signal, ReminderState::Waiting.as_str()],
        )?;
        Ok(())
    }

    pub fn reminders_of(&self, run_id: &str) -> Result<Vec<Reminder>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!("{SELECT} WHERE run_id = ?1"))?;
        let rows = stmt.query_map(params![run_id], row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Waiting reminders whose time has come, the earliest first.
    pub fn due_reminders(&self, now_ms: i64) -> Result<Vec<Reminder>> {
        let conn = self.conn();
        let mut stmt = conn.prepare(&format!("{SELECT} WHERE state = ?1 AND at_ms <= ?2 ORDER BY at_ms, run_id, signal"))?;
        let rows = stmt.query_map(params![ReminderState::Waiting.as_str(), now_ms], row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }
}
