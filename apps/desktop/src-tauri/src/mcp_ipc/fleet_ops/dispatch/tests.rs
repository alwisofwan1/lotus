use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::json;

use super::*;
use crate::mcp_ipc::PendingResult;

fn member(pane: &str, ws: &str, session: Option<&str>) -> McpFleetMember {
    McpFleetMember {
        pane_id: pane.into(),
        agent_address: None,
        surface: None,
        runtime_id: None,
        team_id: None,
        member_id: None,
        address: None,
        workspace_label: None,
        fleet_schema_version: None,
        workspace_id: ws.into(),
        cwd: "/tmp".into(),
        provider: "claude".into(),
        display_name: "Nova".into(),
        legacy_aliases: vec![],
        aliases: vec![],
        status: "live".into(),
        is_alive: true,
        last_output_preview: None,
        headline: None,
        session_id: session.map(Into::into),
        gating: None,
        transcript_path: None,
        can_reply: None,
        can_queue: None,
        mcp_tools_available: None,
        reports_steps: None,
        runner_label: None,
    }
}

/// A window that answers every canvas message with ok.
fn canvas_state() -> Arc<McpIpcState> {
    let state = Arc::new(McpIpcState::new("tok".into()));
    state.replace_fleet("w-test", vec![member("canvas:cp_a:n-nova", "canvas:cp_a", Some("sess-nova"))]);
    state.act_as_window_for_tests();
    let answering = state.clone();
    tokio::spawn(async move {
        let mut answered = 0;
        loop {
            let sent: Vec<_> = answering
                .emitted_for_tests()
                .into_iter()
                .filter(|(event, _)| event == "mcp://dispatch-to-canvas-agent")
                .collect();
            for (_, payload) in sent.iter().skip(answered) {
                let id = payload["requestId"].as_str().unwrap().to_string();
                answering.resolve_pending(&id, PendingResult { ok: true, data: Some(json!({ "delivered": true })), error: None });
            }
            answered = sent.len();
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    });
    state
}

fn hello() -> Message {
    Message { text: "hello".into(), append_newline: true, ..Message::default() }
}

/// The phone wrote a canvas agent's message straight into its PTY, past the bus that resumes the
/// agent's session (ADR-0030). Now a person's message takes the same bus as an agent's.
#[tokio::test]
async fn a_persons_message_to_a_canvas_agent_goes_through_its_bus() {
    let state = canvas_state();
    let delivered = dispatch(&state, None, "canvas:cp_a:n-nova", hello(), Caller::Operator).await.unwrap();

    assert!(matches!(delivered, Delivered::Canvas { ref pane_id, bytes: 5, .. } if pane_id == "canvas:cp_a:n-nova"));
    let events: Vec<String> = state.emitted_for_tests().into_iter().map(|(e, _)| e).collect();
    assert!(events.contains(&"mcp://dispatch-to-canvas-agent".to_string()));
    // The window follows the person, never an agent.
    assert!(events.contains(&"mcp://follow-pane".to_string()));
}

#[tokio::test]
async fn an_agent_is_held_to_the_loop_guard_and_a_person_is_not() {
    let state = canvas_state();
    let agent = Caller::Agent { from_pane_id: Some("p-other") };
    for _ in 0..DISPATCH_LIMIT {
        dispatch(&state, None, "canvas:cp_a:n-nova", hello(), agent).await.unwrap();
    }
    let err = dispatch(&state, None, "canvas:cp_a:n-nova", hello(), agent).await.unwrap_err();
    assert!(matches!(err, FleetError::RateLimited(_)), "{err:?}");

    dispatch(&state, None, "canvas:cp_a:n-nova", hello(), Caller::Operator).await.unwrap();
    let follows = state.emitted_for_tests().into_iter().filter(|(e, _)| e == "mcp://follow-pane").count();
    assert_eq!(follows, 1, "only the person's message moves the board");
}

/// The phone clears its focus on 410, so it must hear it at once, not after an agent's 3 s wait.
#[tokio::test]
async fn a_person_hears_at_once_that_a_pane_has_no_session() {
    let state = Arc::new(McpIpcState::new("tok".into()));
    state.replace_fleet("w-test", vec![member("p-1", "ws-a", None)]);
    let started = Instant::now();

    let err = dispatch(&state, None, "p-1", hello(), Caller::Operator).await.unwrap_err();

    assert!(matches!(err, FleetError::Gone(_)), "{err:?}");
    assert!(started.elapsed() < Duration::from_millis(500));
}

#[tokio::test]
async fn a_person_must_name_the_exact_pane() {
    let state = Arc::new(McpIpcState::new("tok".into()));
    state.replace_fleet("w-test", vec![member("p-1", "ws-a", Some("s-1"))]);

    let err = dispatch(&state, None, "Nova", hello(), Caller::Operator).await.unwrap_err();

    assert!(matches!(err, FleetError::NotFound(_)), "{err:?}");
}

/// Both maps were keyed by pane and never emptied, so every pane ever opened stayed in them.
#[tokio::test]
async fn a_closed_pane_leaves_nothing_behind() {
    let state = canvas_state();
    let pane = "canvas:cp_a:n-nova";
    dispatch(&state, None, pane, hello(), Caller::Agent { from_pane_id: None }).await.unwrap();
    state.record_hook_turn(pane, "idle", 1);

    forget_pane(&state, pane);

    assert!(!state.dispatch_history.lock().contains_key(pane));
    assert!(state.pane_turns_for(&[pane.to_string()]).is_empty());
}

/// Closing through the fleet operation is what empties them.
#[tokio::test]
async fn closing_a_cell_forgets_its_turns() {
    let state = Arc::new(McpIpcState::new("tok".into()));
    state.replace_fleet("w-test", vec![member("p-1", "ws-a", Some("s-1"))]);
    state.act_as_window_for_tests();
    state.record_hook_turn("p-1", "idle", 1);
    let answering = state.clone();
    tokio::spawn(async move {
        loop {
            if let Some((_, p)) = answering.emitted_for_tests().into_iter().find(|(e, _)| e == "mcp://close-cell") {
                let id = p["requestId"].as_str().unwrap().to_string();
                answering.resolve_pending(&id, PendingResult { ok: true, data: None, error: None });
                return;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    });

    crate::mcp_ipc::fleet_ops::close(&state, "p-1", Duration::from_secs(2)).await.unwrap();

    assert!(state.pane_turns_for(&["p-1".to_string()]).is_empty());
}
