use super::{resolve_capture_timeout, CAPTURE_TIMEOUT_DEFAULT_MS, CAPTURE_TIMEOUT_MAX_MS, CAPTURE_TIMEOUT_MIN_MS};
use crate::api_server::tests_support::test_state;
use crate::api_server::ApiState;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use tower::ServiceExt;

#[test]
fn capture_timeout_defaults_and_clamps() {
    let ms = |asked| resolve_capture_timeout(asked).as_millis() as u64;
    assert_eq!(ms(None), CAPTURE_TIMEOUT_DEFAULT_MS);
    assert_eq!(ms(Some(10)), CAPTURE_TIMEOUT_MIN_MS);
    assert_eq!(ms(Some(999_999)), CAPTURE_TIMEOUT_MAX_MS);
    assert_eq!(ms(Some(3000)), 3000);
}

async fn send(state: ApiState, token: &str, method: &str, uri: &str, body: &'static str) -> (StatusCode, String) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"))
        .body(Body::from(body))
        .unwrap();
    let resp = crate::api_server::build_router(state).oneshot(request).await.unwrap();
    let status = resp.status();
    let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
    (status, String::from_utf8_lossy(&bytes).into_owned())
}

/// As the app itself.
async fn post(uri: &str, body: &'static str) -> (StatusCode, String) {
    let state = test_state();
    let key = state.api_key.0.clone();
    send(state, &key, "POST", uri, body).await
}

fn token_for(state: &ApiState, terminal_id: &str) -> String {
    crate::api_auth::terminal_token(&state.api_key, terminal_id)
}

#[tokio::test]
async fn a_request_is_checked_before_any_browser_is_touched() {
    for (uri, body) in [
        ("/api/browser/open", r#"{"terminalId":"t","url":"javascript:alert(1)"}"#),
        ("/api/browser/open", r#"{"terminalId":"","url":"http://localhost:3000"}"#),
        ("/api/browser/search", r#"{"terminalId":"t","query":"  "}"#),
        ("/api/browser/action", r#"{"terminalId":"t","action":{}}"#),
        ("/api/browser/action", r#"{"terminalId":"t","action":{"type":"drag"}}"#),
    ] {
        let (status, said) = post(uri, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{uri} {body}: {said}");
    }
}

#[tokio::test]
async fn without_the_app_nothing_says_ok() {
    for (uri, body) in [
        ("/api/browser/open", r#"{"terminalId":"t","url":"http://localhost:3000"}"#),
        ("/api/browser/navigate", r#"{"terminalId":"t","url":"http://localhost:3000"}"#),
        ("/api/browser/snapshot", r#"{"terminalId":"t","timeoutMs":5000}"#),
        ("/api/browser/search", r#"{"terminalId":"t","query":"Pay"}"#),
        ("/api/browser/logs", r#"{"terminalId":"t"}"#),
        ("/api/browser/action", r#"{"terminalId":"t","action":{"type":"click","ref":"e1"}}"#),
    ] {
        let (status, said) = post(uri, body).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{uri}: {said}");
    }
}

#[tokio::test]
async fn a_terminal_token_is_only_good_for_its_own_browser() {
    let state = test_state();
    let token = token_for(&state, "term-1");
    let (status, body) = send(state.clone(), &token, "POST", "/api/browser/open", r#"{"terminalId":"term-2","url":"http://localhost:3000"}"#).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert!(body.contains("terminal term-1") && body.contains("terminal term-2"), "{body}");

    // Its own, without naming it.
    let (status, body) = send(state.clone(), &token, "GET", "/api/browser/annotation/latest", "").await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains("\"annotation\":null"), "{body}");

    let forged = crate::api_auth::terminal_token(&crate::api_auth::ApiKey("another-key".into()), "term-1");
    let (status, _) = send(state, &forged, "POST", "/api/browser/open", r#"{"url":"http://localhost:3000"}"#).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn an_action_retried_with_its_key_returns_the_first_result_without_running() {
    let state = test_state();
    let crate::browser_action_ledger::Claim::First(mut first) = state.browser_actions.claim("term-1", "click-1") else {
        panic!("fresh key");
    };
    first.dispatched();
    first.finish(&Ok(super::BrowserActionResponse { ok: true, request_id: "r-1".into(), result: serde_json::json!({ "ok": true }) }));
    let token = token_for(&state, "term-1");
    // No app at all: a second run would fail with 503, so a 200 proves it did not run.
    let again = r#"{"action":{"type":"click","ref":"e1"},"idempotencyKey":"click-1"}"#;
    let (status, body) = send(state, &token, "POST", "/api/browser/action", again).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body.contains("\"requestId\":\"r-1\""), "{body}");
}
