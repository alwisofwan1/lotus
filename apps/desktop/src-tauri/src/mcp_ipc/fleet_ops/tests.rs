use std::sync::Arc;
use std::time::Duration;

use serde_json::json;

use super::*;
use crate::mcp_ipc::PendingResult;

/// A state a workspace UI has spoken to, so operations get past the window check.
fn with_window() -> Arc<McpIpcState> {
    let state = Arc::new(McpIpcState::new("tok".into()));
    state.replace_swarm_fleet("w-test", Vec::new());
    state
}

fn spawn_req(provider: &str) -> SpawnRequest {
    SpawnRequest { provider: provider.into(), ..SpawnRequest::default() }
}

/// Answers the first request the window was sent with `result`, once it has been sent.
async fn answer(state: &McpIpcState, event: &str, result: PendingResult) -> serde_json::Value {
    for _ in 0..200 {
        if let Some((_, payload)) = state.emitted_for_tests().into_iter().find(|(e, _)| e == event) {
            let id = payload["requestId"].as_str().unwrap().to_string();
            assert!(state.resolve_pending(&id, result));
            return payload;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    panic!("{event} was never sent");
}

fn ok(data: serde_json::Value) -> PendingResult {
    PendingResult { ok: true, data: Some(data), error: None }
}

#[tokio::test]
async fn a_spawn_that_is_wrong_whatever_the_window_says_is_refused_before_asking() {
    let state = Arc::new(McpIpcState::new("tok".into())); // no window at all: validation comes first
    for req in [
        spawn_req("  "),
        SpawnRequest { permission_mode: Some(" ".into()), ..spawn_req("claude") },
        SpawnRequest { profile_id: Some("no-such-account-zz".into()), ..spawn_req("claude") },
    ] {
        let err = spawn(&state, &req, SPAWN_TIMEOUT).await.unwrap_err();
        assert!(matches!(err, FleetError::BadRequest(_)), "{req:?} gave {err:?}");
    }
    assert!(state.emitted_for_tests().is_empty());
}

#[tokio::test]
async fn without_a_workspace_ui_nothing_is_asked() {
    let state = Arc::new(McpIpcState::new("tok".into()));
    assert!(matches!(spawn(&state, &spawn_req("claude"), SPAWN_TIMEOUT).await, Err(FleetError::NoWindow(_))));
    assert!(matches!(close(&state, "p1", CLOSE_TIMEOUT).await, Err(FleetError::NoWindow(_))));
    assert!(state.pending.lock().is_empty());
}

#[tokio::test]
async fn a_spawn_carries_every_field_to_the_window_and_returns_its_answer() {
    let state = with_window();
    state.act_as_window_for_tests();
    let req = SpawnRequest {
        workspace_id: Some("w1".into()),
        initial_prompt: Some("go".into()),
        runner_id: Some("custom-acme".into()),
        cwd: Some("/tmp".into()),
        role: Some("worker".into()),
        from_pane_id: Some("p0".into()),
        permission_mode: Some("acceptEdits".into()),
        model: Some("opus".into()),
        effort: Some("high".into()),
        frame: Some("F".into()),
        task: Some(SpawnTask { id: "task_1".into(), title: Some("T".into()) }),
        ..spawn_req("claude")
    };
    let call = { let state = Arc::clone(&state); tokio::spawn(async move { spawn(&state, &req, SPAWN_TIMEOUT).await }) };
    let sent = answer(&state, "mcp://spawn-cell", ok(json!({ "paneId": "p9" }))).await;
    assert_eq!(call.await.unwrap(), Ok(json!({ "paneId": "p9" })));
    for (key, value) in [
        ("provider", json!("claude")), ("workspaceId", json!("w1")), ("initialPrompt", json!("go")),
        ("runnerId", json!("custom-acme")), ("cwd", json!("/tmp")), ("role", json!("worker")),
        ("fromPaneId", json!("p0")), ("permissionMode", json!("acceptEdits")), ("model", json!("opus")),
        ("effort", json!("high")), ("frame", json!("F")), ("task", json!({ "id": "task_1", "title": "T" })),
        ("profileId", json!(null)),
    ] {
        assert_eq!(sent[key], value, "{key}");
    }
}

#[tokio::test]
async fn a_failure_comes_back_in_the_windows_own_words() {
    let state = with_window();
    state.act_as_window_for_tests();
    let call = { let state = Arc::clone(&state); tokio::spawn(async move { close(&state, "p1", CLOSE_TIMEOUT).await }) };
    answer(&state, "mcp://close-cell", PendingResult { ok: false, data: None, error: Some("pane p1 is gone".into()) }).await;
    assert_eq!(call.await.unwrap(), Err(FleetError::Failed("pane p1 is gone".into())));
}

#[tokio::test]
async fn a_close_answered_without_data_says_which_pane_closed() {
    let state = with_window();
    state.act_as_window_for_tests();
    let call = { let state = Arc::clone(&state); tokio::spawn(async move { close(&state, "p1", CLOSE_TIMEOUT).await }) };
    answer(&state, "mcp://close-cell", PendingResult { ok: true, data: None, error: None }).await;
    assert_eq!(call.await.unwrap(), Ok(json!({ "ok": true, "paneId": "p1" })));
}

#[tokio::test]
async fn a_window_that_never_answers_times_out_and_leaves_no_pending_slot() {
    let state = with_window();
    state.act_as_window_for_tests();
    let err = close(&state, "p1", Duration::from_millis(20)).await.unwrap_err();
    assert!(matches!(err, FleetError::TimedOut(_)));
    assert!(state.pending.lock().is_empty());
}

/// The phone route registered its slot before an emit that could fail, and kept it forever.
#[tokio::test]
async fn an_emit_that_cannot_reach_the_window_leaves_no_pending_slot() {
    let state = with_window(); // a UI spoke once, but no window takes the event now
    let err = spawn(&state, &spawn_req("claude"), SPAWN_TIMEOUT).await.unwrap_err();
    assert!(matches!(err, FleetError::NoWindow(ref m) if m.contains("cannot reach")), "{err:?}");
    assert!(state.pending.lock().is_empty());
}

#[test]
fn a_spawn_request_reads_both_the_phones_and_the_sidecars_keys() {
    let phone: SpawnRequest = serde_json::from_value(json!({ "provider": "codex", "workspaceId": "w", "permissionMode": "safe", "profileId": "x" })).unwrap();
    let sidecar: SpawnRequest = serde_json::from_value(json!({ "provider": "codex", "workspace_id": "w", "permission_mode": "safe", "profile_id": "x" })).unwrap();
    for req in [phone, sidecar] {
        assert_eq!(req.workspace_id.as_deref(), Some("w"));
        assert_eq!(req.permission_mode.as_deref(), Some("safe"));
        assert_eq!(req.profile_id.as_deref(), Some("x"));
    }
}
