use std::sync::{Arc, Mutex};

use crate::api_auth::ApiKey;
use crate::api_server::{state, ApiState};
use crate::mcp_ipc::McpIpcState;
use crate::notification_event::NotificationEvent;
use crate::pty::{PtyState, PtyStore};

pub fn test_state() -> ApiState {
    let pty_state: PtyState = Arc::new(Mutex::new(PtyStore::default()));
    let api_key = Arc::new(ApiKey("test-secret-key".to_string()));
    let mcp_state = Arc::new(McpIpcState::new("test-ipc-secret".to_string()));
    let (notification_tx, _) =
        tokio::sync::broadcast::channel::<NotificationEvent>(state::NOTIFICATION_CHANNEL_CAPACITY);
    ApiState {
        pty_state,
        api_key,
        port: crate::api_server::API_PORT,
        mcp_state,
        notification_tx,
        browser_actions: Default::default(),
        canvas_browser_local_files: crate::canvas_browser_local_files::LocalFileServeStore::default(
        ),
        transcripts: std::sync::Arc::new(std::sync::Mutex::new(
            crate::agent_hooks::TranscriptStore::new(),
        )),
        hook_sink: None,
        app_handle: None,
    }
}

pub fn auth_header() -> (&'static str, &'static str) {
    ("authorization", "Bearer test-secret-key")
}
