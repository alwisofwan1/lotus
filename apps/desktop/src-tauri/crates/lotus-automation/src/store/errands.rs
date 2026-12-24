//! What LotusBot keeps in mind for the user (ADR-0072): one JSON body per errand, shaped by
//! [`crate::watch::errand`]. Only few are open at a time, so what is due is decided there.

use rusqlite::{params, OptionalExtension};

use super::Store;
use crate::error::Result;
use crate::watch::errand::{Errand, ErrandState};

fn word(state: ErrandState) -> &'static str {
    match state {
        ErrandState::Open => "open",
        ErrandState::Done => "done",
        ErrandState::Cancelled => "cancelled",
    }
}

fn parse(id: &str, json: &str) -> Option<Errand> {
    serde_json::from_str(json).map_err(|e| eprintln!("[automation] errand {id} is not readable: {e}")).ok()
}

fn read(conn: &rusqlite::Connection, id: &str) -> Result<Option<Errand>> {
    let json: Option<String> = conn.query_row("SELECT body_json FROM errands WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
    Ok(json.and_then(|json| parse(id, &json)))
}

impl Store {
    /// Keeps `errand`. `false`: it was kept before, and nothing changed.
    pub fn add_errand(&self, errand: &Errand) -> Result<bool> {
        let added = self.conn().execute(
            "INSERT OR IGNORE INTO errands (id, state, created_ms, body_json) VALUES (?1, ?2, ?3, ?4)",
            params![errand.id, word(errand.state), errand.created_ms, serde_json::to_string(errand)?],
        )?;
        Ok(added == 1)
    }

    /// Changes an errand as it is now, under one lock, so two clicks never undo each other.
    /// `Ok(None)`: there is none with this id. A `change` that refuses changes nothing.
    pub fn change_errand(&self, id: &str, change: impl FnOnce(&mut Errand) -> std::result::Result<(), String>) -> Result<Option<std::result::Result<Errand, String>>> {
        let conn = self.conn();
        let Some(mut errand) = read(&conn, id)? else { return Ok(None) };
        if let Err(refused) = change(&mut errand) {
            return Ok(Some(Err(refused)));
        }
        conn.execute("UPDATE errands SET state = ?2, body_json = ?3 WHERE id = ?1", params![id, word(errand.state), serde_json::to_string(&errand)?])?;
        Ok(Some(Ok(errand)))
    }

    pub fn errand(&self, id: &str) -> Result<Option<Errand>> {
        read(&self.conn(), id)
    }

    /// Everything still to come, the oldest first.
    pub fn open_errands(&self) -> Result<Vec<Errand>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT id, body_json FROM errands WHERE state = 'open' ORDER BY created_ms, id")?;
        let rows: Vec<(String, String)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(rows.iter().filter_map(|(id, json)| parse(id, json)).collect())
    }
}
