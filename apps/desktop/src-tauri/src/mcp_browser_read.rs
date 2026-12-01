//! Sidecar routes for an agent in a Chat or a Code pane to read a browser the human shared with it
//! (`/v1/browser/targets`, `/v1/browser/read`). The rules live in `browser_read`.

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;

use crate::browser_read::{readable_targets, ReadRequest};
use crate::browser_targets::Reader;
use crate::mcp_ipc::{check_auth, SharedState};

/// Who asks: the sidecar's `LOTUS_CHAT_THREAD_ID` and `LOTUS_PANE_ID`.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Caller {
    #[serde(default)]
    pub caller_chat_id: Option<String>,
    #[serde(default)]
    pub caller_pane_id: Option<String>,
}

fn reader_of(state: &SharedState, caller: &Caller) -> Reader {
    let clean = |v: &Option<String>| v.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    Reader {
        chat: clean(&caller.caller_chat_id),
        workspace: clean(&caller.caller_pane_id).and_then(|pane| state.workspace_of_pane(&pane)),
    }
}

pub async fn targets(State(state): State<SharedState>, headers: HeaderMap, Json(caller): Json<Caller>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let targets = readable_targets(&app, &reader_of(&state, &caller));
    Json(serde_json::json!({ "ok": true, "targets": targets })).into_response()
}

#[derive(Debug, Deserialize)]
pub struct ReadBody {
    #[serde(flatten)]
    caller: Caller,
    #[serde(flatten)]
    request: ReadRequest,
}

pub async fn read(State(state): State<SharedState>, headers: HeaderMap, Json(body): Json<ReadBody>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    match crate::browser_read::read(&app, &reader, body.request).await {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}
