//! `contract/api-routes.json`: one `/api` list for the desktop and the standalone host. The host's
//! tests check its router and its ApiClient against the same file.

use std::collections::BTreeSet;

const CONTRACT: &str = include_str!("../../../../../contract/api-routes.json");

fn contract() -> serde_json::Value {
    serde_json::from_str(CONTRACT).expect("api-routes.json parses")
}

/// `:id` and `:pane_id` name the same slot.
fn shape(path: &str) -> String {
    path.split('/')
        .map(|segment| if segment.starts_with(':') { ":_" } else { segment })
        .collect::<Vec<_>>()
        .join("/")
}

/// The `/api` routes `build_router` serves, read from its source: axum cannot list its routes.
fn served_here() -> BTreeSet<String> {
    let source = include_str!("mod.rs");
    let start = source.find("pub fn build_router(").expect("the router");
    let end = start + source[start..].find(".with_state(").expect("the router's end");
    let mut routes = BTreeSet::new();
    for route in source[start..end].split(".route(").skip(1) {
        let path = route.split('"').nth(1).expect("a path");
        if !path.starts_with("/api/") {
            continue;
        }
        for method in ["get", "post", "put", "patch", "delete"] {
            let called = format!("{method}(");
            let found = route.match_indices(&called).any(|(at, _)| {
                at == 0 || route[..at].ends_with(|c: char| c.is_whitespace() || c == '(' || c == '.')
            });
            if found {
                routes.insert(format!("{} {}", method.to_uppercase(), shape(path)));
            }
        }
    }
    routes
}

#[test]
fn the_contract_lists_exactly_the_routes_the_desktop_serves() {
    let served = served_here();
    assert!(served.len() > 40, "read too few routes: {served:?}");
    let listed: BTreeSet<String> = contract()["routes"]
        .as_array()
        .expect("routes")
        .iter()
        .filter(|r| r["desktop"] == true)
        .map(|r| format!("{} {}", r["method"].as_str().unwrap(), shape(r["path"].as_str().unwrap())))
        .collect();
    let unlisted: Vec<_> = served.difference(&listed).collect();
    assert!(unlisted.is_empty(), "served here but not in contract/api-routes.json (desktop: true): {unlisted:?}");
    let missing: Vec<_> = listed.difference(&served).collect();
    assert!(missing.is_empty(), "contract/api-routes.json says the desktop serves these, but it does not: {missing:?}");
}

#[test]
fn a_scrollback_read_is_capped_where_the_host_caps_it() {
    let cap = contract()["scrollbackMaxBytes"].as_u64().expect("scrollbackMaxBytes");
    assert_eq!(super::handlers::fleet::MAX_TAIL_BYTES as u64, cap);
}

/// Whether `got` has `want`'s shape: the same JSON types, every key `want` names (more are
/// allowed), each array item shaped like `want`'s first. An empty array in `want` is any array.
fn same_shape(want: &serde_json::Value, got: &serde_json::Value, at: &str) -> Result<(), String> {
    use serde_json::Value::*;
    match (want, got) {
        (Object(w), Object(g)) => w.iter().try_for_each(|(k, wv)| match g.get(k) {
            Some(gv) => same_shape(wv, gv, &format!("{at}.{k}")),
            None => Err(format!("{at}: no `{k}`")),
        }),
        (Array(w), Array(g)) => match w.first() {
            Some(first) => g.iter().enumerate().try_for_each(|(i, gv)| same_shape(first, gv, &format!("{at}[{i}]"))),
            None => Ok(()),
        },
        (String(_), String(_)) | (Number(_), Number(_)) | (Bool(_), Bool(_)) | (Null, Null) => Ok(()),
        _ => Err(format!("{at}: wanted {want}, got {got}")),
    }
}

/// `contract/fixtures/api/*.json`: the scene is one live Claude pane `p-1` in `ws-1`; the host
/// replays the same files against the same scene.
#[tokio::test]
async fn every_api_fixture_is_answered_in_its_shape() {
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    let scene = Scene::start();
    let app = super::build_router(scene.state.clone());
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../contract/fixtures/api");
    let mut seen = 0;
    for entry in std::fs::read_dir(&dir).expect("contract/fixtures/api") {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy().to_string();
        let fixture: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        let request = &fixture["request"];
        let body = request.get("body").map(|b| b.to_string()).unwrap_or_default();
        let res = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(request["method"].as_str().unwrap())
                    .uri(request["path"].as_str().unwrap())
                    .header("authorization", "Bearer test-secret-key")
                    .header("content-type", "application/json")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = res.status().as_u16();
        let bytes = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        assert_eq!(status as u64, fixture["status"].as_u64().unwrap(), "{name}: {}", String::from_utf8_lossy(&bytes));
        let got: serde_json::Value = if bytes.is_empty() { serde_json::Value::Null } else { serde_json::from_slice(&bytes).unwrap() };
        if let Err(e) = same_shape(&fixture["response"], &got, "response") {
            panic!("{name}: {e}");
        }
        seen += 1;
    }
    assert!(seen >= 14, "read only {seen} fixtures from {}", dir.display());
}

/// The scene both backends share: a live pane `p-1` in `ws-1`, backed by a real PTY that has
/// printed `Running tests`, and a Lotus window that answers spawn and close the way the real
/// one does (`windowAnswer` in a fixture).
struct Scene {
    state: super::ApiState,
    session_id: String,
    answering: tokio::task::JoinHandle<()>,
}

impl Scene {
    fn start() -> Self {
        let state = super::tests_support::test_state();
        let mut command = portable_pty::CommandBuilder::new("/bin/sh");
        command.args(["-c", "printf 'Running tests'; sleep 30"]);
        let session_id = crate::pty::spawn_session("/tmp".into(), "main".into(), 80, 24, None, &state.pty_state, command, None)
            .expect("a PTY for p-1");
        let mut pane = super::handlers::fleet::tests::member("p-1");
        pane.session_id = Some(session_id.clone());
        state.mcp_state.replace_fleet("ws-1", vec![pane]);
        state.mcp_state.act_as_window_for_tests();
        let answering = tokio::spawn(answer_as_the_window(std::sync::Arc::clone(&state.mcp_state)));
        let started = std::time::Instant::now();
        while crate::pty::read_output_tail(&session_id, 64, &state.pty_state).is_empty() {
            assert!(started.elapsed() < std::time::Duration::from_secs(5), "the PTY never printed");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        Self { state, session_id, answering }
    }
}

impl Drop for Scene {
    fn drop(&mut self) {
        self.answering.abort();
        let _ = crate::pty::kill_session(self.session_id.clone(), &self.state.pty_state);
    }
}

/// Answers each spawn and close the window is sent with that fixture's `windowAnswer`.
async fn answer_as_the_window(state: std::sync::Arc<crate::mcp_ipc::McpIpcState>) {
    let mut answered = BTreeSet::new();
    loop {
        for (event, payload) in state.emitted_for_tests() {
            let Some(id) = payload["requestId"].as_str() else { continue };
            if !answered.insert(id.to_string()) {
                continue;
            }
            let data = window_answer(&event);
            state.resolve_pending(id, crate::mcp_ipc::PendingResult { ok: true, data, error: None });
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
}

fn window_answer(event: &str) -> Option<serde_json::Value> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../contract/fixtures/api");
    std::fs::read_dir(dir).ok()?.flatten().find_map(|entry| {
        let fixture: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(entry.path()).ok()?).ok()?;
        let answer = fixture.get("windowAnswer")?;
        (answer["event"] == event).then(|| answer["data"].clone()).filter(|d| !d.is_null())
    })
}
