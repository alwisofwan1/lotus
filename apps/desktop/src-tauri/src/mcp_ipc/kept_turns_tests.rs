use super::*;
use crate::agent_hooks::spawn_watcher;
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

const PANE: &str = "canvas:cp_1:n1";

fn restarted(file: &std::path::Path) -> SharedState {
    let state = Arc::new(McpIpcState::default());
    state.restore_pane_turns(file.to_path_buf());
    state
}

fn live(started: u64) -> HashMap<String, u64> {
    HashMap::from([(PANE.to_string(), started)])
}

fn board(project: &str) -> Option<Board> {
    let nodes = json!([{ "id": "n1", "type": "agent", "name": "Nia" }, { "id": "t1", "type": "terminal" }]);
    (project == "cp_1").then_some(Board { nodes, here: true })
}

fn board_elsewhere(project: &str) -> Option<Board> {
    board(project).map(|board| Board { here: false, ..board })
}

/// A report written `age_ms` ago, as the hook script leaves it.
fn report(dir: &std::path::Path, name: &str, session: &str, status: &str, age_ms: u64) {
    let body = json!({
        "version": 1, "sessionId": session, "agentType": "claude", "event": "stop", "status": status,
        "title": "", "body": "", "userPrompt": "", "cwd": "/repo", "paneId": PANE, "timestamp": now_ms() - age_ms,
    });
    let path = dir.join(name);
    std::fs::write(&path, body.to_string()).unwrap();
    let file = std::fs::File::options().write(true).open(&path).unwrap();
    file.set_modified(SystemTime::now() - Duration::from_millis(age_ms)).unwrap();
}

#[test]
fn a_fact_survives_a_restart_once_the_daemon_confirms_the_pane() {
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("pane-turns.json");
    restarted(&file).record_hook_turn(PANE, "needs-input", 500);

    let state = restarted(&file);
    assert_eq!(state.pane_turn(PANE), None, "not believed before the daemon answered");
    let agents = kept_agents(&state, &live(100), board);
    assert_eq!(state.pane_turn(PANE), Some(("needs-input".into(), 500)));
    assert_eq!(agents.len(), 1);
    assert_eq!((agents[0].name.as_deref(), agents[0].at_ms), (Some("Nia"), Some(500)));
}

#[test]
fn a_fact_about_an_earlier_process_or_a_dead_pane_is_forgotten() {
    for panes in [live(900), HashMap::new()] {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join("pane-turns.json");
        restarted(&file).record_hook_turn(PANE, "running", 500);
        kept_agents(&restarted(&file), &panes, board);
        let state = restarted(&file);
        kept_agents(&state, &live(100), board);
        assert_eq!(state.pane_turn(PANE), None);
    }
}

#[test]
fn a_fact_about_a_machine_that_was_not_asked_keeps_waiting() {
    let tmp = tempfile::tempdir().unwrap();
    let file = tmp.path().join("pane-turns.json");
    restarted(&file).record_hook_turn(PANE, "running", 500);
    let state = restarted(&file);
    kept_agents(&state, &HashMap::new(), board_elsewhere);
    kept_agents(&state, &live(100), board);
    assert_eq!(state.pane_turn(PANE), Some(("running".into(), 500)));
}

#[test]
fn only_agents_that_are_on_a_saved_board_are_listed() {
    let live = ["canvas:cp_1:t1", "canvas:cp_1:closed", "canvas:cp_9:n1", "code-pane"];
    let live = live.into_iter().map(|pane| (pane.to_string(), 0)).collect();
    assert_eq!(kept_agents(&McpIpcState::default(), &live, board), vec![]);
}

#[test]
fn a_turn_that_ended_while_lotus_was_closed_is_known_and_a_nested_agent_does_not_count() {
    let tmp = tempfile::tempdir().unwrap();
    let (file, drops) = (tmp.path().join("pane-turns.json"), tmp.path().join("drops"));
    std::fs::create_dir(&drops).unwrap();
    let hour = 3_600_000;
    {
        let state = restarted(&file);
        state.record_hook_turn(PANE, "running", now_ms() - 5 * hour);
        state.pane_turns.lock().own(PANE, "main");
    }
    report(&drops, "z-old.json", "main", "running", 4 * hour);
    report(&drops, "a-end.json", "main", "idle", 3 * hour);
    report(&drops, "b-nested.json", "other", "running", 2 * hour);
    report(&drops, "c-nested-fresh.json", "other", "running", 1_000);

    let state = restarted(&file);
    let _watcher = spawn_watcher(&drops, Arc::new(McpTurnSink(state.clone()))).unwrap();
    kept_agents(&state, &live(0), board);
    assert_eq!(state.pane_turn(PANE).map(|(turn, _)| turn), Some("idle".into()));
    assert_eq!(std::fs::read_dir(&drops).unwrap().count(), 0, "every report is used up");
}
