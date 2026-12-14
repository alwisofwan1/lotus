//! Sending a message to a cell: the one implementation behind the MCP route (`/v1/dispatch-to-cell`,
//! an agent) and the phone's route (`/api/fleet/dispatch`, a person).
//!
//! They had drifted. The phone wrote a canvas agent's message straight into its PTY, past the
//! message bus ADR-0030 requires; the MCP route announced each write on an event nothing listens
//! to. What still differs is who is asking, and that is [`Caller`]:
//!
//! - an **agent** may name its target, waits briefly for a pane that was just started, and is
//!   held to the loop guard (a runaway A→B→A ping-pong trips it here);
//! - a **person** names the exact pane, is answered at once when it has no session (the phone
//!   clears its focus on that), is never rate-limited, and the window follows them to the pane.
//!
//! Both are refused while the pane waits for an approval: typing into an open approval dialog
//! answers it (spike 2026-11-28).

use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::FleetError;
use crate::mcp_ipc::{
    build_dispatch_write_plan, dispatches_in_window, now_ms, FleetResolution, McpFleetMember,
    McpIpcState, DISPATCH_LIMIT, DISPATCH_WINDOW_MS,
};
use crate::pty::{self, PtyState};

/// How long an agent's dispatch waits for a just-started pane to show up with a session.
pub(crate) const POLL_MAX: Duration = Duration::from_millis(3_000);
const POLL_INTERVAL: Duration = Duration::from_millis(50);
/// The first miss waits longer: it asked the window to push its fleet again.
const FIRST_MISS_WAIT: Duration = Duration::from_millis(500);
/// A canvas agent's message goes through the window's bus, which resumes its session.
pub(crate) const CANVAS_TIMEOUT: Duration = Duration::from_secs(6);

/// Who is sending the message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Caller<'a> {
    /// An agent, through MCP. `from_pane_id` is its own pane: it scopes a name to its project and
    /// tells a canvas receiver who wrote.
    Agent { from_pane_id: Option<&'a str> },
    /// A person, from the phone.
    Operator,
}

/// What to type and how to submit it (see [`build_dispatch_write_plan`]).
#[derive(Debug, Clone, Default)]
pub struct Message {
    pub text: String,
    pub append_newline: bool,
    pub enter_key: Option<String>,
    pub submit_after_paste: Option<bool>,
    pub submit_delay_ms: Option<u64>,
}

/// Where the message went.
#[derive(Debug, Clone, PartialEq)]
pub enum Delivered {
    /// Written into the pane's PTY.
    Pty { pane_id: String, session_id: String, bytes: usize },
    /// Handed to a canvas agent's bus; `data` is the window's answer.
    Canvas { pane_id: String, bytes: usize, data: Value },
}

/// Sends `message` to `target`. `pty` is `None` when the PTY store is not available; only a PTY
/// delivery needs it.
pub async fn dispatch(
    state: &McpIpcState,
    pty: Option<&PtyState>,
    target: &str,
    message: Message,
    caller: Caller<'_>,
) -> Result<Delivered, FleetError> {
    let member = match caller {
        Caller::Agent { from_pane_id } => resolve_for_agent(state, target, from_pane_id).await?,
        Caller::Operator => state
            .fleet_snapshot()
            .into_iter()
            .find(|m| m.pane_id == target)
            .ok_or_else(|| FleetError::NotFound(format!("pane {target}")))?,
    };
    let delivered = if member.workspace_id.starts_with("canvas:") {
        to_canvas(state, &member, message, caller).await?
    } else {
        to_pty(state, pty, member, target, message, caller).await?
    };
    if caller == Caller::Operator {
        // Only for a person: a swarm talks constantly, and following every agent's message would
        // leave the board thrashing between projects. Best-effort: the message is already sent.
        let pane_id = match &delivered {
            Delivered::Pty { pane_id, .. } | Delivered::Canvas { pane_id, .. } => pane_id,
        };
        let _ = state.emit_to_frontend("mcp://follow-pane", json!({ "paneId": pane_id }));
    }
    Ok(delivered)
}

/// Forgets what dispatch and the turn hooks kept for a pane that is gone.
pub fn forget_pane(state: &McpIpcState, pane_id: &str) {
    state.dispatch_history.lock().remove(pane_id);
    state.pane_turns.lock().remove(pane_id);
}

/// An agent's target: a name, an address or a pane id. A pane started a moment ago may not be in
/// the snapshot yet, so a miss asks the window to push again and waits briefly; an ambiguous name
/// never resolves by waiting, so it is answered at once with the exact targets to use.
async fn resolve_for_agent(
    state: &McpIpcState,
    target: &str,
    from_pane_id: Option<&str>,
) -> Result<McpFleetMember, FleetError> {
    // The snapshot only comes from the window: with none ever pushed, nothing can answer.
    if state.fleet_pushed_at().is_none() {
        return Err(FleetError::NoWindow(format!(
            "no fleet snapshot has been received from the Lotus UI yet — open or focus a workspace window on the canvas, then retry dispatch to '{target}'."
        )));
    }
    let started = Instant::now();
    let mut asked_for_refresh = false;
    loop {
        match state.resolve_dispatch_target(target, from_pane_id) {
            FleetResolution::Unique(member) => return Ok(member),
            FleetResolution::Ambiguous(candidates) => return Err(ambiguous(target, &candidates)),
            FleetResolution::NotFound if started.elapsed() >= POLL_MAX => return Err(not_found(state, target)),
            FleetResolution::NotFound if !asked_for_refresh => {
                asked_for_refresh = true;
                let _ = state.emit_to_frontend("mcp://request-fleet-refresh", json!({ "target": target }));
                tokio::time::sleep(FIRST_MISS_WAIT).await;
            }
            FleetResolution::NotFound => tokio::time::sleep(POLL_INTERVAL).await,
        }
    }
}

/// Always names real targets (agent address, else pane id), and says whether the collision is
/// inside one project — "dispatch from that project" is useless advice when you are already there.
fn ambiguous(target: &str, candidates: &[McpFleetMember]) -> FleetError {
    let same_project = candidates.iter().all(|m| m.workspace_id == candidates[0].workspace_id);
    let name = |m: &McpFleetMember| m.agent_address.clone().unwrap_or_else(|| m.pane_id.clone());
    let where_ = candidates
        .iter()
        .map(|m| format!("{} in {}", name(m), m.workspace_label.as_deref().unwrap_or(&m.workspace_id)))
        .collect::<Vec<_>>()
        .join("; ");
    let targets = candidates.iter().map(name).collect::<Vec<_>>().join(", ");
    let scope = if same_project {
        "it matches more than one agent in this project"
    } else {
        "it matches agents in multiple projects"
    };
    FleetError::Busy(format!(
        "target '{target}' is ambiguous — {scope} ({where_}). Pass one of these exact targets instead: {targets}."
    ))
}

pub(crate) fn not_found(state: &McpIpcState, target: &str) -> FleetError {
    let mut names: Vec<String> =
        state.fleet_snapshot().into_iter().filter(|m| m.is_alive).map(|m| m.display_name).collect();
    names.sort();
    names.dedup();
    let roster = if names.is_empty() { "none".to_string() } else { names.join(", ") };
    FleetError::NotFound(format!(
        "no live agent matches '{target}'. Live agents: [{roster}]. Call lotus_list_fleet to refresh, then dispatch by an exact name or pane_id."
    ))
}

/// The loop guard, for agents only: at most [`DISPATCH_LIMIT`] messages to one pane per window.
fn hold_to_rate_guard(state: &McpIpcState, member: &McpFleetMember, label: &str, caller: Caller<'_>) -> Result<(), FleetError> {
    if caller == Caller::Operator {
        return Ok(());
    }
    let now = now_ms();
    let mut history = state.dispatch_history.lock();
    let sent = history.entry(member.pane_id.clone()).or_default();
    sent.retain(|&t| now.saturating_sub(t) < DISPATCH_WINDOW_MS);
    let recent = dispatches_in_window(sent, now, DISPATCH_WINDOW_MS);
    if recent >= DISPATCH_LIMIT {
        return Err(FleetError::RateLimited(format!(
            "handoff rate guard: {recent} dispatches to '{label}' within {}s — possible loop; pausing",
            DISPATCH_WINDOW_MS / 1000
        )));
    }
    sent.push(now);
    Ok(())
}

fn refuse_while_approval_is_open(state: &McpIpcState, pane_id: &str) -> Result<(), FleetError> {
    if state.hook_permissions.is_pending(pane_id) {
        return Err(FleetError::Busy(format!(
            "pane {pane_id} is waiting for an approval; answer it before sending a message."
        )));
    }
    Ok(())
}

/// ADR-0030: a canvas agent gets its message through the window's bus (which resumes its
/// session), never as raw PTY input. The resolved pane id is sent, so the window delivers to that
/// exact node instead of guessing at a name again.
async fn to_canvas(
    state: &McpIpcState,
    member: &McpFleetMember,
    message: Message,
    caller: Caller<'_>,
) -> Result<Delivered, FleetError> {
    refuse_while_approval_is_open(state, &member.pane_id)?;
    hold_to_rate_guard(state, member, &member.display_name, caller)?;
    let from_pane_id = match caller {
        Caller::Agent { from_pane_id } => from_pane_id,
        Caller::Operator => None,
    };
    let bytes = message.text.len();
    let payload = json!({
        "target": member.pane_id,
        "text": message.text,
        // Who sent it, so the receiver can reply by name instead of reading it as the user's.
        "fromPaneId": from_pane_id,
    });
    let data = super::ask(state, "mcp://dispatch-to-canvas-agent", payload, CANVAS_TIMEOUT, "deliver to the canvas agent", json!({}));
    let data = data.await.map_err(|err| match err {
        // The window's own words: the node is gone, or not on this canvas.
        FleetError::Failed(m) => FleetError::NotFound(m),
        FleetError::TimedOut(_) => {
            FleetError::TimedOut("canvas dispatch timed out — is the Lotus window open on the canvas?".into())
        }
        other => other,
    })?;
    Ok(Delivered::Canvas { pane_id: member.pane_id.clone(), bytes, data })
}

async fn to_pty(
    state: &McpIpcState,
    pty: Option<&PtyState>,
    member: McpFleetMember,
    target: &str,
    message: Message,
    caller: Caller<'_>,
) -> Result<Delivered, FleetError> {
    let session_id = match caller {
        Caller::Operator => member
            .session_id
            .clone()
            .ok_or_else(|| FleetError::Gone(format!("pane {} has no live PTY session", member.pane_id)))?,
        // A pane started a moment ago may not carry its session id yet.
        Caller::Agent { .. } => wait_for_session(state, target).await?,
    };
    refuse_while_approval_is_open(state, &member.pane_id)?;
    hold_to_rate_guard(state, &member, target, caller)?;
    let pty = pty.ok_or_else(|| FleetError::NoWindow("PTY state unavailable".into()))?;
    let plan = build_dispatch_write_plan(
        &member,
        message.text,
        message.append_newline,
        message.enter_key.as_deref(),
        message.submit_after_paste,
        message.submit_delay_ms,
    );
    for (index, write) in plan.writes.iter().enumerate() {
        // A TUI gets its submit key as a separate write after a pause: one write carrying both
        // is taken as a paste and the Enter is lost.
        if index > 0 && plan.delay_before_submit_ms > 0 {
            tokio::time::sleep(Duration::from_millis(plan.delay_before_submit_ms)).await;
        }
        pty::write_to_session(session_id.clone(), write.clone(), pty)
            .map_err(|err| FleetError::Failed(format!("dispatch failed: {err}")))?;
    }
    Ok(Delivered::Pty { pane_id: member.pane_id, session_id, bytes: plan.bytes })
}

async fn wait_for_session(state: &McpIpcState, target: &str) -> Result<String, FleetError> {
    let started = Instant::now();
    loop {
        if let Some(session_id) = state.resolve_fleet_member(target).and_then(|m| m.session_id) {
            return Ok(session_id);
        }
        if started.elapsed() >= POLL_MAX {
            return Err(FleetError::Gone(format!(
                "cell '{target}' is in the fleet but has no live PTY session (it may have exited)."
            )));
        }
        tokio::time::sleep(POLL_INTERVAL).await;
    }
}

#[cfg(test)]
mod tests;
