//! Fleet operations: starting, closing and messaging cells, the one implementation behind every
//! route. Messaging lives in [`dispatch`].
//!
//! Panes belong to the Lotus window, so each operation asks it (`mcp://spawn-cell`,
//! `mcp://close-cell`) and waits for its answer through the pending table. Three callers used to
//! write that by hand — the MCP routes, the phone's `api_server` routes and `ensure_fleet` — and
//! they had drifted: only the phone checked an empty provider, only MCP carried `cwd`/`frame`/
//! `task`, and the phone leaked its pending slot when the emit failed. Each route now only turns
//! a [`FleetError`] into its own wire format (plain text for MCP, JSON `ApiError` for the phone),
//! so status codes stay what each client already reads (ADR-0011: two transports, one body).

use std::fmt;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::McpIpcState;

pub(crate) mod dispatch;

/// The window has a runner to launch and a pane to register before it can answer with an id.
/// Its own spawn bridge allows itself 5s; 10s leaves room for frontend latency.
pub const SPAWN_TIMEOUT: Duration = Duration::from_secs(10);
/// Removing a pane is local work: a longer wait only makes a hung window look like a slow one.
pub const CLOSE_TIMEOUT: Duration = Duration::from_secs(6);

/// Why an operation did not happen. Each route maps these to its own status codes.
#[derive(Debug, Clone, PartialEq)]
pub enum FleetError {
    /// The request itself is wrong; nothing was asked of the window.
    BadRequest(String),
    /// No window is listening on a workspace, or the event could not reach it.
    NoWindow(String),
    /// The window did not answer in time.
    TimedOut(String),
    /// The window answered with a failure, in its own words.
    Failed(String),
    /// No cell matches the target.
    NotFound(String),
    /// The cell is known but has no live session (it exited).
    Gone(String),
    /// The cell cannot take this now: an approval is open, or the name matches several cells.
    Busy(String),
    /// The loop guard: too many messages to one cell in a short time.
    RateLimited(String),
}

impl fmt::Display for FleetError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::BadRequest(m)
            | Self::NoWindow(m)
            | Self::TimedOut(m)
            | Self::Failed(m)
            | Self::NotFound(m)
            | Self::Gone(m)
            | Self::Busy(m)
            | Self::RateLimited(m) => f.write_str(m),
        }
    }
}

/// A cell to start. Accepts the phone's camelCase and the MCP sidecar's snake_case keys, and is
/// sent to the window in camelCase — one field list instead of one per route.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnRequest {
    /// Which agent to launch: `claude`, `codex`, …
    pub provider: String,
    /// The workspace to start it in; the window uses its active one when absent.
    #[serde(default, alias = "workspace_id")]
    pub workspace_id: Option<String>,
    /// First task, typed into the cell once it is up (the orchestrator pattern).
    #[serde(default, alias = "initial_prompt")]
    pub initial_prompt: Option<String>,
    /// Runner id when it is not the provider's own — how a custom runner (`custom-acme`) is named.
    #[serde(default, alias = "runner_id")]
    pub runner_id: Option<String>,
    /// Working directory for the new cell.
    #[serde(default)]
    pub cwd: Option<String>,
    /// Role label (orchestration metadata).
    #[serde(default)]
    pub role: Option<String>,
    /// The agent pane that asked for this spawn (`LOTUS_PANE_ID`): the window puts the new pane
    /// in that agent's group and counts spawn generations from it. Absent for a person.
    #[serde(default, alias = "from_pane_id")]
    pub from_pane_id: Option<String>,
    /// A stop from the runner's own scale (`bootstrap.runners[].permissions[]`). A process
    /// argument, so this is its one moment. The window owns the vocabulary; only an empty value
    /// is refused here.
    #[serde(default, alias = "permission_mode")]
    pub permission_mode: Option<String>,
    /// Model alias and effort (`spawn-tuning` in `contract/README.md`); absent keeps the CLI's.
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    /// Canvas Frame to place the cell in: a Frame id or its exact title.
    #[serde(default)]
    pub frame: Option<String>,
    /// The Lotus task this cell is for; the canvas groups an agent's cells for one task.
    #[serde(default)]
    pub task: Option<SpawnTask>,
    /// Claude only: the account to run as. Absent = the chosen one; `default` = no config dir.
    #[serde(default, alias = "profile_id")]
    pub profile_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SpawnTask {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
}

/// Starts a cell. Answers once the window has **registered** the pane, not when the agent inside
/// is ready: a caller that needs more waits for the fleet snapshot to carry it.
pub async fn spawn(state: &McpIpcState, req: &SpawnRequest, timeout: Duration) -> Result<Value, FleetError> {
    validate(req)?;
    if !state.workspace_ui_seen() {
        return Err(no_window("start agents"));
    }
    let payload = serde_json::to_value(req).map_err(|e| FleetError::BadRequest(e.to_string()))?;
    ask(state, "mcp://spawn-cell", payload, timeout, "start the agent", json!({})).await
}

/// Closes a cell by pane id.
pub async fn close(state: &McpIpcState, pane_id: &str, timeout: Duration) -> Result<Value, FleetError> {
    if !state.workspace_ui_seen() {
        return Err(no_window("close cells"));
    }
    let payload = json!({ "paneId": pane_id });
    let closed = ask(state, "mcp://close-cell", payload, timeout, "close the cell", json!({ "ok": true, "paneId": pane_id })).await?;
    dispatch::forget_pane(state, pane_id);
    Ok(closed)
}

/// What is wrong whatever the window would say. Refused here because otherwise the window starts
/// the cell and only its PTY fails, after the caller was told it started.
fn validate(req: &SpawnRequest) -> Result<(), FleetError> {
    if req.provider.trim().is_empty() {
        return Err(FleetError::BadRequest("provider is required".into()));
    }
    if req.permission_mode.as_deref().is_some_and(|mode| mode.trim().is_empty()) {
        return Err(FleetError::BadRequest(
            "permissionMode must name a stop from the runner's scale, or be omitted".into(),
        ));
    }
    if let Some(id) = req.profile_id.as_deref() {
        if crate::accounts::find(id).is_none() {
            let known: Vec<String> = crate::accounts::claude_accounts().into_iter().map(|a| a.id).collect();
            return Err(FleetError::BadRequest(format!(
                "no account named \"{id}\" — this machine has {}",
                known.join(", ")
            )));
        }
    }
    Ok(())
}

/// Asks whether a board is listening, not whether cells exist: keying on the second is what once
/// refused a spawn into an empty project.
fn no_window(to: &str) -> FleetError {
    FleetError::NoWindow(format!(
        "no active Lotus workspace UI — open the Lotus window on a workspace so it can {to}"
    ))
}

/// Emits `event` with a fresh request id and waits for the window's answer. The pending slot is
/// dropped on every path that will never be answered, so a sender is never held forever.
async fn ask(
    state: &McpIpcState,
    event: &str,
    mut payload: Value,
    timeout: Duration,
    what: &str,
    default: Value,
) -> Result<Value, FleetError> {
    let (request_id, rx) = state.register_pending();
    payload["requestId"] = Value::String(request_id.clone());
    if let Err(err) = state.emit_to_frontend(event, payload) {
        state.forget_pending(&request_id);
        return Err(FleetError::NoWindow(format!("cannot reach the Lotus window: {err}")));
    }
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(result)) if result.ok => Ok(result.data.unwrap_or(default)),
        // The window's own words: it knows things no route does (the pane was already gone, it
        // belongs to another workspace), and paraphrasing would lose the only diagnosis.
        Ok(Ok(result)) => Err(FleetError::Failed(result.error.unwrap_or_else(|| format!("could not {what}")))),
        Ok(Err(_)) => Err(FleetError::Failed(format!("could not {what}: the request was dropped"))),
        Err(_) => {
            state.forget_pending(&request_id);
            Err(FleetError::TimedOut(format!(
                "the Lotus workspace UI did not {what} within {}s (is the window open on a workspace?)",
                timeout.as_secs()
            )))
        }
    }
}

#[cfg(test)]
mod tests;
