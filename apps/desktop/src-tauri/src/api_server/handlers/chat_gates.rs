//! LotusBot's approval cards for Pocket (#392): the cards waiting for a click, and an answer from
//! the phone. The first answer wins; a card already answered on the desktop gives 409.

use axum::extract::{Path, State};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::Manager;

use crate::api_auth::RequireAuth;
use crate::api_server::error::ApiError;
use crate::api_server::state::ApiState;
use crate::chat_runtime::ChatRuntime;

fn runtime(state: &ApiState) -> Option<ChatRuntime> {
    state.app_handle.as_ref()?.try_state::<ChatRuntime>().map(|r| r.inner().clone())
}

/// `GET /api/chat/gates` — oldest first; none while Chat has not started.
pub async fn list_gates(State(state): State<ApiState>, _: RequireAuth) -> Json<Value> {
    let gates = runtime(&state).map(|r| r.waiting_gates()).unwrap_or_default();
    Json(json!({ "gates": gates }))
}

#[derive(Debug, Deserialize)]
pub struct AnswerGateRequest {
    pub approve: bool,
}

/// `POST /api/chat/gates/:id` — Approve or Reject from the phone.
pub async fn answer_gate(
    State(state): State<ApiState>,
    _: RequireAuth,
    Path(id): Path<String>,
    Json(req): Json<AnswerGateRequest>,
) -> Result<Json<Value>, ApiError> {
    let runtime = runtime(&state).ok_or_else(|| ApiError::Unavailable("Chat is not running on this Mac".into()))?;
    match runtime.answer_gate_from_phone(&id, req.approve) {
        Ok(true) => Ok(Json(json!({ "ok": true, "id": id }))),
        Ok(false) => Err(ApiError::Conflict(format!("card {id} is no longer waiting"))),
        Err(error) => Err(ApiError::Internal(error)),
    }
}
