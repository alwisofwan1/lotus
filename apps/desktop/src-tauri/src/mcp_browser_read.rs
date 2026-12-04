//! Sidecar routes for an agent in a Chat or a Code pane to use the browser next to it
//! (`/v1/browser/targets`, `/v1/browser/read`, `/v1/browser/act`, `/v1/browser/navigate`,
//! `/v1/browser/wait`, `/v1/browser/view`, `/v1/browser/screenshot`). The rules live in `browser_agent`, `browser_agent_nav` and
//! `browser_agent_policy`.

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;

use crate::browser_agent::{shared_targets, ActRequest};
use crate::browser_agent_nav::{NavRequest, WaitRequest};
use crate::browser_agent_shot::ShotRequest;
use crate::browser_agent_view::ViewRequest;
use crate::browser_read::ReadRequest;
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

/// The caller pane's agent name, for the cursor it gets in the page.
fn pane_name(state: &SharedState, caller: &Caller) -> Option<String> {
    let pane = caller.caller_pane_id.as_deref()?.trim();
    state.fleet_snapshot().into_iter().find(|m| m.pane_id == pane).map(|m| m.display_name)
}

pub async fn targets(State(state): State<SharedState>, headers: HeaderMap, Json(caller): Json<Caller>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let targets = shared_targets(&app, &reader_of(&state, &caller));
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
    let name = pane_name(&state, &body.caller);
    match crate::browser_read::read(&app, &reader, name, body.request).await {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct ActBody {
    #[serde(flatten)]
    caller: Caller,
    #[serde(flatten)]
    request: ActRequest,
}

pub async fn act(State(state): State<SharedState>, headers: HeaderMap, Json(body): Json<ActBody>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    match crate::browser_agent::act(&app, &reader, name, body.request).await {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct NavBody {
    #[serde(flatten)]
    caller: Caller,
    #[serde(flatten)]
    request: NavRequest,
}

pub async fn navigate(State(state): State<SharedState>, headers: HeaderMap, Json(body): Json<NavBody>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    let pane = body.caller.caller_pane_id.as_deref().map(str::trim).filter(|p| !p.is_empty());
    match crate::browser_agent_nav::navigate(&app, &reader, pane, name, body.request).await {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct WaitBody {
    #[serde(flatten)]
    caller: Caller,
    #[serde(flatten)]
    request: WaitRequest,
}

pub async fn wait(State(state): State<SharedState>, headers: HeaderMap, Json(body): Json<WaitBody>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    match crate::browser_agent_nav::wait_for(&app, &reader, name, body.request).await {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct ViewBody {
    #[serde(flatten)]
    caller: Caller,
    #[serde(flatten)]
    request: ViewRequest,
}

pub async fn view(State(state): State<SharedState>, headers: HeaderMap, Json(body): Json<ViewBody>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    match crate::browser_agent_view::set_view(&app, &reader, name, body.request).await {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct ShotBody {
    #[serde(flatten)]
    caller: Caller,
    #[serde(flatten)]
    request: ShotRequest,
}

pub async fn screenshot(State(state): State<SharedState>, headers: HeaderMap, Json(body): Json<ShotBody>) -> Response {
    if let Err(resp) = check_auth(&headers, state.secret()) {
        return resp;
    }
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    // The pictures are kept per chat, else per pane.
    let owner = body.caller.caller_chat_id.clone().or_else(|| body.caller.caller_pane_id.clone()).unwrap_or_default();
    match crate::browser_agent_shot::screenshot(&app, &reader, name, &owner, body.request).await {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}
