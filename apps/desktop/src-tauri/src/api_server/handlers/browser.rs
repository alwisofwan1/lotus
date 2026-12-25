//! The browser of a Canvas terminal, for the `lotus-browser` CLI and the first agent API
//! (`/api/browser/*`, with one token per terminal). The work is `browser_agent`'s, as for every other
//! Lotus Browser: these routes only say which terminal asks, and keep the replies they always gave.

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;
use tokio::time::Duration;

use crate::api_auth::{AuthCaller, Caller};
use crate::api_server::ApiState;
use crate::browser_agent::{ActRequest, Refused};
use crate::browser_agent_nav::{Home, NavRequest};
use crate::browser_read::{ReadCommand, ReadRequest};
use crate::browser_targets::Reader;

// ─── Capture timeout policy ───────────────────────────────────────────────────

const CAPTURE_TIMEOUT_DEFAULT_MS: u64 = 1800;
const CAPTURE_TIMEOUT_MIN_MS: u64 = 500;
pub(crate) const CAPTURE_TIMEOUT_MAX_MS: u64 = 10_000;

/// Resolve a caller-supplied capture budget into a clamped, safe deadline. A
/// slow page can legitimately need longer than the 1800 ms default, but an
/// unbounded budget would let a hung page pin a request handler indefinitely.
pub(crate) fn resolve_capture_timeout(requested: Option<u64>) -> Duration {
    let ms = requested
        .unwrap_or(CAPTURE_TIMEOUT_DEFAULT_MS)
        .clamp(CAPTURE_TIMEOUT_MIN_MS, CAPTURE_TIMEOUT_MAX_MS);
    Duration::from_millis(ms)
}

// ─── Request / response types ─────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserOpenRequest {
    #[serde(default)]
    pub terminal_id: String,
    pub url: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserOpenResponse {
    pub ok: bool,
    pub webview_label: String,
    pub url: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserNavigateRequest {
    #[serde(default)]
    pub terminal_id: String,
    pub url: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserNavigateResponse {
    pub ok: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserTerminalQuery {
    #[serde(default)]
    pub terminal_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserAnnotationResponse {
    pub ok: bool,
    /// Always null since 2026-12-25: the human's notes come as a message in the terminal.
    pub annotation: Option<Value>,
    pub note: &'static str,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSnapshotRequest {
    #[serde(default)]
    pub terminal_id: String,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSnapshotResponse {
    pub ok: bool,
    pub request_id: String,
    pub snapshot: Value,
    /// Absolute path to a freshly captured PNG screenshot of the page, or `None`
    /// when the native capture was unavailable (e.g. node parked/off-screen).
    /// The agent reads this file to see the page exactly as rendered.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_path: Option<String>,
    /// Captured screenshot dimensions in pixels, when an image was produced.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenshotMeta {
    pub width: u32,
    pub height: u32,
    pub bytes: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSearchRequest {
    #[serde(default)]
    pub terminal_id: String,
    pub query: String,
    pub max_results: Option<usize>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSearchResponse {
    pub ok: bool,
    pub request_id: String,
    pub search: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserLogsRequest {
    #[serde(default)]
    pub terminal_id: String,
    /// Optional filter: any of "console" | "network" | "error". Empty/absent = all kinds.
    #[serde(default)]
    pub kinds: Option<Vec<String>>,
    /// Only return entries with a `seq` greater than this cursor (from a prior response's `maxSeq`).
    #[serde(default)]
    pub since: Option<i64>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserLogsResponse {
    pub ok: bool,
    pub request_id: String,
    pub logs: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserActionRequest {
    #[serde(default)]
    pub terminal_id: String,
    /// Action object: `{ "type": "click"|"type"|"fill_form"|"select_option"|"press_key", ... }`.
    pub action: Value,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    /// The same key on a retry gets the first attempt's outcome instead of a second run (G4).
    #[serde(default)]
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserActionResponse {
    pub ok: bool,
    pub request_id: String,
    pub result: Value,
}

/// The terminal a browser request acts for. A terminal token acts for its own terminal: the body
/// may leave `terminalId` out, and naming another one is refused (audit G7). The app key must
/// name one.
fn own_terminal(caller: &Caller, asked: &str) -> Result<String, (StatusCode, String)> {
    let asked = asked.trim();
    match caller {
        Caller::Terminal(own) if asked.is_empty() || asked == own => Ok(own.clone()),
        Caller::Terminal(own) => Err((
            StatusCode::FORBIDDEN,
            format!(
                "This token belongs to terminal {own}, so it cannot use the browser of terminal {asked}."
            ),
        )),
        Caller::Lotus if asked.is_empty() => {
            Err((StatusCode::BAD_REQUEST, "terminalId is required".into()))
        }
        Caller::Lotus => Ok(asked.to_string()),
    }
}

// ─── The caller, as the shared browser knows it ───────────────────────────────

/// Under the 8 s the CLI gives a request.
const OPEN_BUDGET_MS: u64 = 4_000;

struct Asking {
    app: AppHandle,
    reader: Reader,
    home: Home,
}

fn asking(state: &ApiState, terminal_id: &str) -> Result<Asking, Refused> {
    let app = state.app_handle.clone().ok_or((StatusCode::SERVICE_UNAVAILABLE, "Tauri app handle unavailable".to_string()))?;
    // A Canvas pane goes by its terminal, or by `canvas:<project>:<terminal>[:recover:…]`.
    let member = state.mcp_state.fleet_snapshot().into_iter().find(|member| member.pane_id.split(':').any(|part| part == terminal_id));
    let folder = member.as_ref().map(|m| m.cwd.clone()).filter(|cwd| !cwd.is_empty());
    Ok(Asking {
        app,
        reader: Reader { terminal: Some(terminal_id.to_string()), ..Reader::default() },
        home: Home { folder, name: member.map(|m| m.display_name) },
    })
}

async fn go(state: &ApiState, terminal_id: &str, url: &str) -> Result<Value, Refused> {
    if !crate::canvas_browser_local_files::is_file_url(url) {
        crate::browser_preview::normalize_browser_preview_url(url).map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    }
    let Asking { app, reader, home } = asking(state, terminal_id)?;
    let request = NavRequest { target: None, url: Some(url.to_string()), history: None, wait_ms: Some(OPEN_BUDGET_MS) };
    crate::browser_agent_nav::navigate(&app, &reader, None, home.name.clone(), home, request).await
}

async fn read(state: &ApiState, terminal_id: &str, request: ReadRequest) -> Result<Value, Refused> {
    let Asking { app, reader, home } = asking(state, terminal_id)?;
    crate::browser_read::read(&app, &reader, home.name, request).await
}

fn request_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

fn text(value: &Value, key: &str) -> String {
    value[key].as_str().unwrap_or_default().to_string()
}

// ─── Routes ──────────────────────────────────────────────────────────────────

pub async fn open_browser(
    AuthCaller(caller): AuthCaller,
    State(state): State<ApiState>,
    Json(req): Json<BrowserOpenRequest>,
) -> Result<Json<BrowserOpenResponse>, Refused> {
    let terminal = own_terminal(&caller, &req.terminal_id)?;
    let done = go(&state, &terminal, &req.url).await?;
    Ok(Json(BrowserOpenResponse { ok: true, webview_label: text(&done, "target"), url: text(&done, "url") }))
}

pub async fn navigate_browser(
    AuthCaller(caller): AuthCaller,
    State(state): State<ApiState>,
    Json(req): Json<BrowserNavigateRequest>,
) -> Result<Json<BrowserNavigateResponse>, Refused> {
    let terminal = own_terminal(&caller, &req.terminal_id)?;
    go(&state, &terminal, &req.url).await?;
    Ok(Json(BrowserNavigateResponse { ok: true }))
}

pub async fn snapshot_browser(
    AuthCaller(caller): AuthCaller,
    State(state): State<ApiState>,
    Json(req): Json<BrowserSnapshotRequest>,
) -> Result<Json<BrowserSnapshotResponse>, Refused> {
    let terminal = own_terminal(&caller, &req.terminal_id)?;
    let request = ReadRequest { timeout_ms: req.timeout_ms, ..ReadRequest::new(ReadCommand::Snapshot) };
    let mut seen = read(&state, &terminal, request).await?;
    Ok(Json(BrowserSnapshotResponse {
        ok: true,
        request_id: request_id(),
        snapshot: seen["snapshot"].take(),
        image_path: seen["imagePath"].as_str().map(str::to_string),
        image: seen.get_mut("image").map(Value::take).filter(|image| !image.is_null()),
    }))
}

pub async fn search_browser(
    AuthCaller(caller): AuthCaller,
    State(state): State<ApiState>,
    Json(req): Json<BrowserSearchRequest>,
) -> Result<Json<BrowserSearchResponse>, Refused> {
    let terminal = own_terminal(&caller, &req.terminal_id)?;
    if req.query.trim().is_empty() {
        return Err((StatusCode::BAD_REQUEST, "query is required".into()));
    }
    let request = ReadRequest { query: Some(req.query), max_results: req.max_results, timeout_ms: req.timeout_ms, ..ReadRequest::new(ReadCommand::Search) };
    let mut found = read(&state, &terminal, request).await?;
    Ok(Json(BrowserSearchResponse { ok: true, request_id: request_id(), search: found["search"].take() }))
}

pub async fn logs_browser(
    AuthCaller(caller): AuthCaller,
    State(state): State<ApiState>,
    Json(req): Json<BrowserLogsRequest>,
) -> Result<Json<BrowserLogsResponse>, Refused> {
    let terminal = own_terminal(&caller, &req.terminal_id)?;
    let request = ReadRequest { kinds: req.kinds, since: req.since, timeout_ms: req.timeout_ms, ..ReadRequest::new(ReadCommand::Logs) };
    let mut said = read(&state, &terminal, request).await?;
    Ok(Json(BrowserLogsResponse { ok: true, request_id: request_id(), logs: said["logs"].take() }))
}

pub async fn get_latest_annotation(
    AuthCaller(caller): AuthCaller,
    Query(q): Query<BrowserTerminalQuery>,
) -> Result<Json<BrowserAnnotationResponse>, Refused> {
    own_terminal(&caller, &q.terminal_id)?;
    Ok(Json(BrowserAnnotationResponse {
        ok: true,
        annotation: None,
        note: "The human's notes on the page come as a message in this terminal, when they send them.",
    }))
}

pub async fn action_browser(
    AuthCaller(caller): AuthCaller,
    State(state): State<ApiState>,
    Json(mut req): Json<BrowserActionRequest>,
) -> Result<Json<BrowserActionResponse>, Refused> {
    use crate::browser_action_ledger::{outcome_of, Claim, MAX_KEY_LEN};
    req.terminal_id = own_terminal(&caller, &req.terminal_id)?;
    let key = req.idempotency_key.as_deref().map(str::trim).filter(|k| !k.is_empty());
    let Some(key) = key else {
        return run_action(&state, &req, None).await.map(Json);
    };
    if key.len() > MAX_KEY_LEN {
        return Err((StatusCode::BAD_REQUEST, format!("idempotencyKey is longer than {MAX_KEY_LEN} characters")));
    }
    match state.browser_actions.claim(&req.terminal_id, key) {
        Claim::Seen(first) => outcome_of(first, resolve_capture_timeout(req.timeout_ms)).await.map(Json),
        Claim::First(mut ticket) => {
            let outcome = run_action(&state, &req, Some(&mut ticket)).await;
            ticket.finish(&outcome);
            outcome.map(Json)
        }
    }
}

async fn run_action(
    state: &ApiState,
    req: &BrowserActionRequest,
    ticket: Option<&mut crate::browser_action_ledger::Ticket<BrowserActionResponse>>,
) -> Result<BrowserActionResponse, Refused> {
    let kind = req.action.get("type").and_then(Value::as_str).ok_or((StatusCode::BAD_REQUEST, "action.type is required".to_string()))?;
    if !crate::browser_agent::ACTIONS.contains(&kind) {
        return Err((StatusCode::BAD_REQUEST, format!("Unsupported action \"{kind}\"; expected one of: {}", crate::browser_agent::ACTIONS.join(", "))));
    }
    let Asking { app, reader, home } = asking(state, &req.terminal_id)?;
    // From here on it may have run, also when no answer comes back.
    if let Some(ticket) = ticket {
        ticket.dispatched();
    }
    let request = ActRequest { target: None, action: req.action.clone(), timeout_ms: req.timeout_ms, bare: false };
    let result = crate::browser_agent::act(&app, &reader, home.name, request).await?;
    Ok(BrowserActionResponse { ok: result["ok"].as_bool().unwrap_or(false), request_id: request_id(), result })
}

// ─── Screenshots ─────────────────────────────────────────────────────────────

/// Sanitize a terminal id into a safe single-path-segment file stem.
fn sanitize_terminal_for_file(terminal_id: &str) -> String {
    let cleaned: String = terminal_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    if trimmed.is_empty() {
        "canvas-browser".into()
    } else {
        trimmed.chars().take(96).collect()
    }
}

/// Parse width/height from a PNG's IHDR chunk (big-endian u32 at bytes 16 & 20).
fn png_dimensions(bytes: &[u8]) -> (u32, u32) {
    if bytes.len() < 24 {
        return (0, 0);
    }
    let width = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let height = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    (width, height)
}

/// How long a screenshot is kept. The agent reads it right after the snapshot; past that it is only
/// a copy of a signed-in page on disk.
pub(crate) const SCREENSHOT_KEEP_FOR: Duration = Duration::from_secs(24 * 60 * 60);

pub(crate) fn screenshot_dir() -> std::path::PathBuf {
    crate::paths::lotus_state_dir().join("canvas-screenshots")
}

/// Deletes the screenshots older than `keep_for`. Run on every save and once at app start, so none
/// stays long even when snapshots stop. Only `.png` files are touched; a failure is skipped.
pub(crate) fn sweep_old_screenshots(dir: &std::path::Path, keep_for: Duration) -> usize {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    let now = std::time::SystemTime::now();
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("png") {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let old = meta.is_file()
            && meta.modified().ok().and_then(|at| now.duration_since(at).ok()).is_some_and(|age| age > keep_for);
        if old && std::fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    removed
}

/// Write the PNG to the persistent per-terminal screenshot path (latest wins, so
/// captures stay bounded) and return its absolute path plus dimensions. The path
/// is under the Lotus state dir so it survives long enough for the agent to read.
pub(crate) fn persist_screenshot_png(
    terminal_id: &str,
    png: &[u8],
) -> Result<(String, ScreenshotMeta), String> {
    let dir = screenshot_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("create screenshot dir: {e}"))?;
    sweep_old_screenshots(&dir, SCREENSHOT_KEEP_FOR);
    let path = dir.join(format!("{}.png", sanitize_terminal_for_file(terminal_id)));
    std::fs::write(&path, png).map_err(|e| format!("write screenshot: {e}"))?;
    let (width, height) = png_dimensions(png);
    Ok((
        path.to_string_lossy().into_owned(),
        ScreenshotMeta {
            width,
            height,
            bytes: png.len(),
        },
    ))
}

#[cfg(test)]
mod screenshot_sweep_tests {
    use super::*;
    use std::time::SystemTime;

    fn aged(path: &std::path::Path, age: Duration) {
        std::fs::write(path, b"x").unwrap();
        let file = std::fs::File::options().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() - age).unwrap();
    }

    #[test]
    fn only_old_screenshots_go() {
        let dir = tempfile::tempdir().unwrap();
        let day = Duration::from_secs(24 * 60 * 60);
        aged(&dir.path().join("old.png"), day * 2);
        aged(&dir.path().join("new.png"), Duration::from_secs(60));
        aged(&dir.path().join("old.txt"), day * 2);
        std::fs::create_dir(dir.path().join("dir.png")).unwrap();
        assert_eq!(sweep_old_screenshots(dir.path(), day), 1);
        assert!(!dir.path().join("old.png").exists());
        assert!(dir.path().join("new.png").exists());
        assert!(dir.path().join("old.txt").exists(), "not a screenshot");
        assert!(dir.path().join("dir.png").exists());
    }

    #[test]
    fn a_missing_folder_is_nothing_to_do() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(sweep_old_screenshots(&dir.path().join("none"), Duration::ZERO), 0);
    }
}

#[cfg(test)]
#[path = "browser_tests.rs"]
mod tests;
