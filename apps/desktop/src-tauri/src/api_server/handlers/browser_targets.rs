//! Agent API v2: browsers addressed as targets (`/api/browser/targets[/:id/…]`).
//!
//! A client lists the targets it may use, then sends each command to one by id. The id is opaque
//! to clients; today it is `canvas:<terminal id>`, since only Canvas browsers take agent commands
//! (Chat and Code browsers come with step 7). The v1 routes (`/api/browser/open`, … with
//! `terminalId` in the body) stay and do the work: each v2 route resolves its target to a
//! terminal and hands over, so the two can never drift apart.
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::Serialize;

use super::browser::{
    self, BrowserActionRequest, BrowserActionResponse, BrowserAnnotationResponse,
    BrowserLogsRequest, BrowserLogsResponse, BrowserNavigateRequest, BrowserNavigateResponse,
    BrowserOpenRequest, BrowserOpenResponse, BrowserSearchRequest, BrowserSearchResponse,
    BrowserSnapshotRequest, BrowserSnapshotResponse, BrowserTerminalQuery,
};
use crate::api_auth::{AuthCaller, Caller};
use crate::api_server::ApiState;

type ApiError = (StatusCode, String);

const CANVAS_PREFIX: &str = "canvas:";

pub fn canvas_target_id(terminal_id: &str) -> String {
    format!("{CANVAS_PREFIX}{terminal_id}")
}

/// The terminal behind a target id.
fn terminal_of(target: &str) -> Result<String, ApiError> {
    match target.strip_prefix(CANVAS_PREFIX).map(str::trim) {
        Some(terminal) if !terminal.is_empty() => Ok(terminal.to_string()),
        _ => Err((
            StatusCode::NOT_FOUND,
            format!("No browser target \"{target}\". List the targets with GET /api/browser/targets."),
        )),
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTarget {
    pub id: String,
    pub kind: &'static str,
    pub terminal_id: String,
    /// The browser exists now. A target that is not open yet takes `open`.
    pub open: bool,
    pub url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BrowserTargetsResponse {
    pub ok: bool,
    pub targets: Vec<BrowserTarget>,
}

// ─── GET /api/browser/targets ────────────────────────────────────────────────

/// The targets this caller may use. A terminal token sees its own terminal's browser, open or
/// not yet; the app key sees every open one.
pub async fn list_targets(
    AuthCaller(caller): AuthCaller,
    State(state): State<ApiState>,
) -> Json<BrowserTargetsResponse> {
    let open = state
        .app_handle
        .as_ref()
        .map(|app| tauri::Manager::state::<crate::browser_targets::BrowserTargetRegistry>(app).canvas_browsers())
        .unwrap_or_default();
    let target = |terminal_id: String, url: Option<tauri::Url>, open: bool| BrowserTarget {
        id: canvas_target_id(&terminal_id),
        kind: "canvas",
        terminal_id,
        open,
        url: url.map(|u| u.to_string()),
    };
    let targets = match caller {
        Caller::Terminal(own) => {
            let url = open.into_iter().find(|(terminal, _)| *terminal == own).map(|(_, url)| url);
            let is_open = url.is_some();
            vec![target(own, url.flatten(), is_open)]
        }
        Caller::Lotus => open.into_iter().map(|(terminal, url)| target(terminal, url, true)).collect(),
    };
    Json(BrowserTargetsResponse { ok: true, targets })
}

// ─── Per-target commands: resolve the target, then the v1 handler does the work ──

macro_rules! target_post {
    ($name:ident, $request:ty, $response:ty, $v1:path) => {
        pub async fn $name(
            caller: AuthCaller,
            state: State<ApiState>,
            Path(target): Path<String>,
            Json(mut req): Json<$request>,
        ) -> Result<Json<$response>, ApiError> {
            req.terminal_id = terminal_of(&target)?;
            $v1(caller, state, Json(req)).await
        }
    };
}

target_post!(open_target, BrowserOpenRequest, BrowserOpenResponse, browser::open_browser);
target_post!(navigate_target, BrowserNavigateRequest, BrowserNavigateResponse, browser::navigate_browser);
target_post!(snapshot_target, BrowserSnapshotRequest, BrowserSnapshotResponse, browser::snapshot_browser);
target_post!(search_target, BrowserSearchRequest, BrowserSearchResponse, browser::search_browser);
target_post!(logs_target, BrowserLogsRequest, BrowserLogsResponse, browser::logs_browser);
target_post!(action_target, BrowserActionRequest, BrowserActionResponse, browser::action_browser);

pub async fn annotation_target(
    caller: AuthCaller,
    state: State<ApiState>,
    Path(target): Path<String>,
) -> Result<Json<BrowserAnnotationResponse>, ApiError> {
    let query = BrowserTerminalQuery { terminal_id: terminal_of(&target)? };
    browser::get_latest_annotation(caller, state, Query(query)).await
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::http::Request;
    use tower::ServiceExt;

    use super::*;

    async fn send(token: &str, method: &str, uri: &str, body: &'static str) -> (StatusCode, String) {
        let state = crate::api_server::tests_support::test_state();
        state.browser_annotations.set(crate::canvas_browser::CanvasBrowserAnnotation {
            terminal_id: "term-1".into(),
            payload: "picked".into(),
            url: "http://localhost:3000/".into(),
            captured_at: 1,
        });
        let token = match token {
            "app" => state.api_key.0.clone(),
            terminal => crate::api_auth::terminal_token(&state.api_key, terminal),
        };
        let resp = crate::api_server::build_router(state)
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(uri)
                    .header("Authorization", format!("Bearer {token}"))
                    .header("content-type", "application/json")
                    .body(Body::from(body))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX).await.unwrap();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    #[tokio::test]
    async fn a_terminal_sees_its_own_target_before_it_is_open() {
        let (status, body) = send("term-1", "GET", "/api/browser/targets", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(
            json["targets"],
            serde_json::json!([{ "id": "canvas:term-1", "kind": "canvas", "terminalId": "term-1", "open": false, "url": null }])
        );
    }

    #[tokio::test]
    async fn the_app_key_sees_only_open_targets() {
        let (_, body) = send("app", "GET", "/api/browser/targets", "").await;
        assert_eq!(body, r#"{"ok":true,"targets":[]}"#);
    }

    #[tokio::test]
    async fn a_target_command_reaches_the_v1_handler() {
        let (status, body) = send("term-1", "GET", "/api/browser/targets/canvas:term-1/annotation", "").await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body.contains("picked"), "{body}");
    }

    #[tokio::test]
    async fn a_terminal_cannot_use_another_terminals_target() {
        let (status, _) = send(
            "term-1",
            "POST",
            "/api/browser/targets/canvas:term-2/open",
            r#"{"url":"http://localhost:3000"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn an_unknown_target_says_how_to_find_one() {
        let (status, body) = send(
            "term-1",
            "POST",
            "/api/browser/targets/preview:chat-1/navigate",
            r#"{"url":"http://localhost:3000"}"#,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert!(body.contains("GET /api/browser/targets"), "{body}");
    }
}
