//! Sidecar routes for an agent in a Chat or a Code pane to use the browser next to it
//! (`/v1/browser/targets`, `/v1/browser/read`, `/v1/browser/act`, `/v1/browser/navigate`,
//! `/v1/browser/tabs`, `/v1/browser/wait`, `/v1/browser/view`, `/v1/browser/screenshot`). The rules live in `browser_agent`, `browser_agent_nav` and
//! `browser_agent_policy`.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;

use crate::browser_agent::{shared_targets, steps, ActRequest};
use crate::browser_agent_nav::tabs::{TabsAction, TabsRequest};
use crate::browser_agent_nav::{Home, NavRequest, WaitRequest};
use crate::browser_agent_shot::ShotRequest;
use crate::browser_agent_view::ViewRequest;
use crate::browser_read::ReadRequest;
use crate::browser_targets::Reader;
use crate::mcp_ipc::SharedState;

/// Who asks: the sidecar's `LOTUS_CHAT_THREAD_ID` and `LOTUS_PANE_ID`.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Caller {
    #[serde(default)]
    pub caller_chat_id: Option<String>,
    #[serde(default)]
    pub caller_pane_id: Option<String>,
    /// `AGENT_CANVAS_TERMINAL_ID`: an agent on a Canvas.
    #[serde(default)]
    pub caller_terminal_id: Option<String>,
}

fn reader_of(state: &SharedState, caller: &Caller) -> Reader {
    let clean = |v: &Option<String>| v.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    if let Some(terminal) = clean(&caller.caller_terminal_id) {
        return Reader { terminal: Some(terminal), ..Reader::default() };
    }
    let pane = clean(&caller.caller_pane_id);
    Reader { terminal: None, chat: clean(&caller.caller_chat_id), workspace: pane.as_deref().and_then(|pane| state.workspace_of_pane(pane)), pane }
}

/// The caller's folder and name, for a page Lotus opens with no bar (`browser_agent_nav::Home`).
fn home_of(app: &tauri::AppHandle, state: &SharedState, caller: &Caller, reader: &Reader) -> Home {
    use tauri::Manager;
    if let (Some(id), Some(chat)) = (&reader.chat, app.try_state::<crate::chat_runtime::ChatRuntime>()) {
        let name = chat.list_threads().ok().and_then(|all| all.into_iter().find(|t| &t.id == id)).and_then(|t| t.agent_name);
        return Home { folder: chat.local_folder(id).ok(), name };
    }
    let pane = caller.caller_pane_id.as_deref().unwrap_or_default().trim();
    let member = state.fleet_snapshot().into_iter().find(|m| m.pane_id == pane);
    Home { folder: member.map(|m| m.cwd).filter(|cwd| !cwd.is_empty()), name: None }
}

/// The caller pane's agent name, for the cursor it gets in the page.
fn pane_name(state: &SharedState, caller: &Caller) -> Option<String> {
    let pane = caller.caller_pane_id.as_deref()?.trim();
    state.fleet_snapshot().into_iter().find(|m| m.pane_id == pane).map(|m| m.display_name)
}

pub async fn targets(State(state): State<SharedState>, Json(caller): Json<Caller>) -> Response {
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

pub async fn read(State(state): State<SharedState>, Json(body): Json<ReadBody>) -> Response {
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
    /// Several steps instead of one `action` (`lotus_browser_run`).
    #[serde(default)]
    steps: Option<Vec<serde_json::Value>>,
}

pub async fn act(State(state): State<SharedState>, Json(body): Json<ActBody>) -> Response {
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    let done = match body.steps {
        Some(steps) => crate::browser_agent::run::run(&app, &reader, name, body.request.target, steps).await,
        None => crate::browser_agent::act(&app, &reader, name, body.request).await,
    };
    match done {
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

pub async fn navigate(State(state): State<SharedState>, Json(body): Json<NavBody>) -> Response {
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    let pane = body.caller.caller_pane_id.as_deref().map(str::trim).filter(|p| !p.is_empty());
    let home = home_of(&app, &state, &body.caller, &reader);
    let (target, url, history) = (body.request.target.clone(), body.request.url.clone(), body.request.history);
    let began = steps::Began::now();
    let done = crate::browser_agent_nav::navigate(&app, &reader, pane, name.clone(), home, body.request).await;
    began.end(&app, &reader, name, target.as_deref(), steps::opening(url.as_deref(), history, &done), &done).await;
    match done {
        Ok(value) => Json(value).into_response(),
        Err(refused) => refused.into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct TabsBody {
    #[serde(flatten)]
    caller: Caller,
    #[serde(flatten)]
    request: TabsRequest,
}

pub async fn tabs(State(state): State<SharedState>, Json(body): Json<TabsBody>) -> Response {
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    let home = home_of(&app, &state, &body.caller, &reader);
    let (action, url) = (body.request.action, body.request.url.clone());
    let began = steps::Began::now();
    let done = crate::browser_agent_nav::tabs::manage(&app, &reader, name.clone(), home, body.request).await;
    if action == TabsAction::New && url.is_some() {
        began.end(&app, &reader, name, None, steps::opening(url.as_deref(), None, &done), &done).await;
    }
    match done {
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

pub async fn wait(State(state): State<SharedState>, Json(body): Json<WaitBody>) -> Response {
    let Some(app) = state.app_handle() else {
        return (StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle not registered yet").into_response();
    };
    let reader = reader_of(&state, &body.caller);
    let name = pane_name(&state, &body.caller);
    let target = body.request.target.clone();
    let (words, began) = (steps::waiting(body.request.text.as_deref(), body.request.text_gone.as_deref()), steps::Began::now());
    let done = crate::browser_agent_nav::wait_for(&app, &reader, name.clone(), body.request).await;
    began.end(&app, &reader, name, target.as_deref(), words, &done).await;
    match done {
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

pub async fn view(State(state): State<SharedState>, Json(body): Json<ViewBody>) -> Response {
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

pub async fn screenshot(State(state): State<SharedState>, Json(body): Json<ShotBody>) -> Response {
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
