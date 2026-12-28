//! What the agents on other machines last reported, for projects that are not on screen.
//!
//! A remote hook calls this desktop through `ssh -R`, which is open only for the project on screen
//! (`useMachineTunnel`): with another project open, or Lotus closed, the call reaches nobody. So the
//! hook also leaves its last report on its own machine (`remote_hook.sh`), and this reads it over
//! the SSH connection the pane's session already keeps.

use std::collections::HashMap;

use lotus_sessiond::proto::SessionInfo;
use serde::Serialize;

use super::kept_turns::{kept_agents, Board, KeptAgent};
use super::{now_ms, McpIpcState};
use crate::agent_hooks::parse_drop_payload;
use crate::api_server::handlers::hooks::fill_derived_fields;
use crate::cli_tools::{format_ssh_target, run_ssh_shell_command, SshCommandMode, SshToolTarget};
use crate::codecanvas_store::{CodeCanvasProjectLocation, CodeCanvasProjectSnapshot};
use crate::error::{other, AppError};
use crate::pty::{remote::is_ours, sessiond_client};
use crate::remote_transport::RemoteTransport;

/// Prints every pane's last report, one JSON object a line. Reports nobody renewed for a month
/// belong to panes that are long gone.
const READ_REPORTS: &str = r#"cd "$HOME/.lotus-pane-turns" 2>/dev/null || exit 0
find . -name '*.json*' -mtime +30 -exec rm -f {} + 2>/dev/null
cat ./*.json 2>/dev/null
exit 0
"#;

#[derive(Serialize, Clone, Debug)]
pub struct MachineAgents {
    pub machine: String,
    pub agents: Vec<KeptAgent>,
}

/// The key a machine's session daemon is registered under.
pub fn machine_key(target: &SshToolTarget) -> Result<String, AppError> {
    Ok(format!("{}:{}", format_ssh_target(target)?, target.port.unwrap_or(22)))
}

/// `project`'s board, seen from `machine` (`None` = this one).
pub fn board_on(project: CodeCanvasProjectSnapshot, machine: Option<&str>) -> Board {
    let runs_on = match project.meta.location {
        Some(CodeCanvasProjectLocation::Ssh { host, user, port, .. }) => {
            machine_key(&SshToolTarget { host, user, port }).ok()
        }
        _ => None,
    };
    Board { nodes: project.nodes, here: runs_on.as_deref() == machine }
}

/// The agents of this desktop on every machine that is connected now. A machine that does not
/// answer is left out, which is not the same as having none.
pub fn remote_agents(
    state: &McpIpcState,
    transport: &RemoteTransport,
    project: impl Fn(&str) -> Option<CodeCanvasProjectSnapshot>,
) -> Vec<MachineAgents> {
    let mut machines = Vec::new();
    for (machine, daemon) in sessiond_client::connected_remotes() {
        let Ok(listed) = daemon.list() else { continue };
        let live = live_canvas_panes(&listed, sessiond_client::desktop_id());
        if !live.is_empty() {
            // Without the reports the agents are still worth listing.
            match read_reports(&machine, transport) {
                Ok(reports) => take_reports(state, &reports, &live),
                Err(err) => eprintln!("[pane-turn] {machine}: could not read the last reports: {err}"),
            }
        }
        let agents = kept_agents(state, &live, |id| project(id).map(|p| board_on(p, Some(&machine))));
        machines.push(MachineAgents { machine, agents });
    }
    machines
}

fn live_canvas_panes(listed: &[SessionInfo], client: &str) -> HashMap<String, u64> {
    let now = now_ms();
    listed
        .iter()
        .filter(|s| is_ours(s, client))
        .filter_map(|s| Some((s.owner.pane_id.clone()?, now.saturating_sub(s.started_ago_ms))))
        .filter(|(pane_id, _)| pane_id.starts_with("canvas:"))
        .collect()
}

fn read_reports(machine: &str, transport: &RemoteTransport) -> Result<String, AppError> {
    let target = crate::pty::remote::target_of(machine).ok_or_else(|| other("no SSH target known"))?;
    let output = run_ssh_shell_command(&target, READ_REPORTS, SshCommandMode::NoTty, Some(transport))?;
    if !output.status.success() {
        return Err(other(String::from_utf8_lossy(&output.stderr).trim().to_string()));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Takes over each live pane's report when it is newer than what is known. Anything else on the
/// output (a greeting, another desktop's panes) is passed over.
fn take_reports(state: &McpIpcState, reports: &str, live: &HashMap<String, u64>) {
    for line in reports.lines() {
        let Ok(report) = parse_drop_payload(&fill_derived_fields(line.as_bytes())) else { continue };
        let Some(pane_id) = report.pane_id.as_deref().filter(|id| live.contains_key(*id)) else { continue };
        let at_ms = report.timestamp.max(0) as u64;
        match state.pane_turn(pane_id) {
            Some((_, known)) if known >= at_ms => {}
            Some(_) => state.record_hook_turn(pane_id, &report.status, at_ms),
            // Not known yet: `kept_agents` first checks that it is about this process.
            None => state.pane_turns.lock().catch_up(pane_id, &report.status, at_ms),
        }
    }
}

#[cfg(test)]
#[path = "remote_turns_tests.rs"]
mod tests;
