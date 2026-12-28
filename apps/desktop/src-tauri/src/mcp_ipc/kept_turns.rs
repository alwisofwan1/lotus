//! What an agent last reported, kept across a restart of Lotus.
//!
//! An agent in the session daemon outlives the app (ADR-0067), but what Lotus knew about it did not:
//! the turn facts were only in memory, and reports that arrived while Lotus was closed were deleted
//! after five minutes. So facts are also written to `<state dir>/pane-turns.json`, and old reports
//! are still read for their turn (`HookEventSink::catch_up`).
//!
//! What is read back is not believed at once. It waits in `unconfirmed` until the daemon says the
//! pane still runs the process the fact is about; a new process in the same pane starts clean.

use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{now_ms, McpIpcState, SharedState};
use crate::agent_hooks::{DropPayload, HookEventSink};

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
struct Kept {
    turn: String,
    at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    session: Option<String>,
}

/// The last turn fact of every pane. A plain map until [`PaneTurns::restore`] gives it a file.
#[derive(Default)]
pub struct PaneTurns {
    facts: HashMap<String, (String, u64)>,
    /// The agent session each pane was last seen to run.
    owners: HashMap<String, String>,
    unconfirmed: HashMap<String, Kept>,
    file: Option<PathBuf>,
}

impl PaneTurns {
    pub fn get(&self, pane_id: &str) -> Option<&(String, u64)> {
        self.facts.get(pane_id)
    }

    pub fn insert(&mut self, pane_id: String, fact: (String, u64)) {
        self.unconfirmed.remove(&pane_id);
        // A busy agent reports "running" for every tool; only a change is worth a write.
        let changed = self.facts.get(&pane_id).is_none_or(|known| known.0 != fact.0);
        self.facts.insert(pane_id, fact);
        if changed {
            self.save();
        }
    }

    pub fn remove(&mut self, pane_id: &str) {
        let waiting = self.unconfirmed.remove(pane_id).is_some();
        if self.facts.remove(pane_id).is_some() || waiting {
            self.save();
        }
    }

    fn own(&mut self, pane_id: &str, session: &str) {
        if self.owners.get(pane_id).is_some_and(|known| known == session) {
            return;
        }
        self.owners.insert(pane_id.to_string(), session.to_string());
        self.save();
    }

    fn restore(&mut self, file: PathBuf) {
        let kept: HashMap<String, Kept> = crate::json::read_json(&file).unwrap_or_default();
        for (pane, fact) in &kept {
            if let Some(session) = &fact.session {
                self.owners.entry(pane.clone()).or_insert_with(|| session.clone());
            }
        }
        self.unconfirmed = kept;
        self.file = Some(file);
    }

    /// An old report, read after a restart: newer than what is known, or nothing.
    pub(super) fn catch_up(&mut self, pane_id: &str, turn: &str, at_ms: u64) {
        let known = self.unconfirmed.get(pane_id).map(|k| k.at_ms);
        if known.is_some_and(|at| at > at_ms) || self.facts.contains_key(pane_id) {
            return;
        }
        let kept = Kept { turn: turn.to_string(), at_ms, session: None };
        self.unconfirmed.insert(pane_id.to_string(), kept);
    }

    /// Takes over the facts of panes that still run the process they are about (`live` = pane id
    /// and when its process started) and forgets the others `asked` covers; a pane of a machine that
    /// was not asked keeps waiting. Returns what became known.
    fn confirm(&mut self, live: &HashMap<String, u64>, asked: impl Fn(&str) -> bool) -> Vec<(String, String, u64)> {
        let mut known = Vec::new();
        let before = self.unconfirmed.len();
        for (pane, kept) in std::mem::take(&mut self.unconfirmed) {
            if live.get(&pane).is_some_and(|started| *started <= kept.at_ms) {
                self.facts.insert(pane.clone(), (kept.turn.clone(), kept.at_ms));
                known.push((pane, kept.turn, kept.at_ms));
            } else if live.contains_key(&pane) || asked(&pane) {
                self.owners.remove(&pane);
            } else {
                self.unconfirmed.insert(pane, kept);
            }
        }
        if self.unconfirmed.len() != before {
            self.save();
        }
        known
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        let mut all = self.unconfirmed.clone();
        for (pane, (turn, at_ms)) in &self.facts {
            all.insert(pane.clone(), Kept { turn: turn.clone(), at_ms: *at_ms, session: None });
        }
        for (pane, kept) in &mut all {
            kept.session = self.owners.get(pane).cloned();
        }
        if let Err(err) = crate::json::write_json(file, &all) {
            eprintln!("[pane-turn] could not keep the turn facts: {err}");
        }
    }
}

impl McpIpcState {
    /// Reads the facts of the last run. Call before the hook watcher starts.
    pub fn restore_pane_turns(&self, file: PathBuf) {
        self.pane_turns.lock().restore(file);
    }

    /// Is this report from another agent than the pane's, for a pane no window has drawn since the
    /// restart? The process tree cannot say yet (`hook_not_from_pane` needs the pane's PTY), but
    /// nobody can start a new session in such a pane either, so the session id decides: a nested
    /// `claude -p` always has its own.
    fn is_foreign_while_unseen(&self, pane_id: &str, session_id: Option<&str>) -> bool {
        let Some(session) = session_id else { return false };
        let owner = self.pane_turns.lock().owners.get(pane_id).cloned();
        owner.is_some_and(|owner| owner != session) && self.resolve_session_id(pane_id).is_none()
    }
}

/// Bridges the agent-hooks watcher into the MCP turn-state map: every drop file that carries a
/// LOTUS_PANE_ID lands here and (a) updates the pane's turn state for the fleet projection and
/// (b) wakes any in-flight `wait_for_cell_ready` on that pane. Payloads without a pane id
/// (codespace terminals, external CLIs) are ignored — nothing to correlate.
pub struct McpTurnSink(pub SharedState);

impl HookEventSink for McpTurnSink {
    fn emit_hook(&self, payload: &DropPayload) {
        let Some(pane_id) = payload.pane_id.as_deref() else { return };
        let session = payload.session_id.as_deref();
        let agent_pid = payload.agent_pid.and_then(|pid| u32::try_from(pid).ok());
        if self.0.is_foreign_while_unseen(pane_id, session)
            || !self.0.hook_belongs_to_pane(pane_id, agent_pid, session)
        {
            return;
        }
        if let Some(session) = session {
            self.0.pane_turns.lock().own(pane_id, session);
        }
        self.0
            .record_hook_turn(pane_id, &payload.status, payload.timestamp.max(0) as u64);
    }

    fn catch_up(&self, payload: &DropPayload) {
        let Some(pane_id) = payload.pane_id.as_deref() else { return };
        if !self.0.is_foreign_while_unseen(pane_id, payload.session_id.as_deref()) {
            let at_ms = payload.timestamp.max(0) as u64;
            self.0.pane_turns.lock().catch_up(pane_id, &payload.status, at_ms);
        }
    }
}

/// What the store says about a pane's project.
pub struct Board {
    pub nodes: Value,
    /// Its agents run on the machine whose sessions are being looked at.
    pub here: bool,
}

/// An agent of a Canvas Project that is running in a session daemon.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeptAgent {
    pub pane_id: String,
    pub node_id: String,
    pub project_id: String,
    pub name: Option<String>,
    pub turn: Option<String>,
    pub at_ms: Option<u64>,
}

/// The agents that are still running, of every project, drawn or not. `live` = pane id and when its
/// process started, on one machine; `board_of` = a project's saved board.
pub fn kept_agents(
    state: &McpIpcState,
    live: &HashMap<String, u64>,
    board_of: impl Fn(&str) -> Option<Board>,
) -> Vec<KeptAgent> {
    let project_of = |pane_id: &str| Some(pane_id.strip_prefix("canvas:")?.split_once(':')?.0.to_string());
    let asked = |pane_id: &str| project_of(pane_id).and_then(|id| board_of(&id)).is_some_and(|board| board.here);
    let confirmed = state.pane_turns.lock().confirm(live, asked);
    for (pane_id, turn, at_ms) in confirmed {
        let fact = serde_json::json!({ "paneId": pane_id, "turn": turn, "atMs": at_ms });
        let _ = state.emit_to_frontend("mcp://pane-turn", fact);
    }
    let mut boards: HashMap<String, Option<Board>> = HashMap::new();
    let mut agents: Vec<KeptAgent> = live
        .keys()
        .filter_map(|pane_id| {
            let (project_id, node_id) = pane_id.strip_prefix("canvas:")?.split_once(':')?;
            let board = boards.entry(project_id.to_string()).or_insert_with(|| board_of(project_id));
            let node = board.as_ref()?.nodes.as_array()?.iter().find(|node| node["id"] == node_id)?;
            if !matches!(node["type"].as_str(), Some("agent" | "critic")) {
                return None;
            }
            let fact = state.pane_turn(pane_id);
            Some(KeptAgent {
                pane_id: pane_id.clone(),
                node_id: node_id.to_string(),
                project_id: project_id.to_string(),
                name: node["name"].as_str().filter(|name| !name.is_empty()).map(str::to_string),
                turn: fact.as_ref().map(|(turn, _)| turn.clone()),
                at_ms: fact.map(|(_, at_ms)| at_ms),
            })
        })
        .collect();
    agents.sort_by(|a, b| a.pane_id.cmp(&b.pane_id));
    agents
}

/// The panes with a process in this machine's session daemon, and when each one started. An error
/// is not "none": the caller must not forget facts over a daemon that was slow to answer.
pub fn live_panes() -> std::io::Result<HashMap<String, u64>> {
    #[cfg(unix)]
    if let Some(daemon) = crate::pty::sessiond_client::daemon() {
        let now = now_ms();
        return Ok(daemon
            .list()?
            .into_iter()
            .filter_map(|s| Some((s.owner.pane_id?, now.saturating_sub(s.started_ago_ms))))
            .collect());
    }
    Ok(HashMap::new())
}

#[cfg(test)]
#[path = "kept_turns_tests.rs"]
mod tests;
