//! Agents read the browser of their Chat or Code workspace (audit step 7).
//!
//! Who may read what is decided in `browser_agent` (Settings, trusted sites, a question for any
//! other site). This module keeps the per-site "Allow here" grant: it covers the site the page was
//! on and ends by itself when the browser commits a page from another site (decided 2026-12-01,
//! option A), and the read commands themselves.

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, Url, Webview, Window};
use tokio::time::Duration;

use crate::browser_page_rpc::PageRpc;
use crate::browser_preview::{embedded_browser_preview_slot_label, targets};
use crate::browser_agent::{admit, page_call, page_script, Refused, Working};
use crate::browser_agent_policy::Need;
use crate::browser_targets::{origin_of, Grantee, ReadGrant, Reader};
use crate::error::AppError;

const ELEMENT_JS: &str = include_str!("../../scripts/browser/element-inspect.js");

/// To the browser's window: a grant began or ended. `{label, allowed, reason?, origin?}`.
pub const READ_GRANT_EVENT: &str = "browser-preview-read-grant";
/// To every window: an agent reads or acts in this browser now. `{label, active}`.
pub const READING_EVENT: &str = "browser-preview-reading";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReadGrantView {
    pub label: String,
    pub grantee_kind: &'static str,
    pub grantee_id: String,
    pub origin: String,
}

impl ReadGrantView {
    fn new(label: &str, grant: &ReadGrant) -> Self {
        let (grantee_kind, grantee_id) = match &grant.grantee {
            Grantee::Chat(id) => ("chat", id.clone()),
            Grantee::Workspace(id) => ("workspace", id.clone()),
            Grantee::Terminal(id) => ("terminal", id.clone()),
        };
        Self { label: label.to_string(), grantee_kind, grantee_id, origin: grant.origin.clone() }
    }
}

pub fn grantee_from(kind: &str, id: &str) -> Result<Grantee, AppError> {
    let id = id.trim();
    if id.is_empty() {
        return Err(AppError::Other("A read grant needs a chat, workspace or terminal id.".into()));
    }
    match kind {
        "chat" => Ok(Grantee::Chat(id.to_string())),
        "workspace" => Ok(Grantee::Workspace(id.to_string())),
        "terminal" => Ok(Grantee::Terminal(id.to_string())),
        other => Err(AppError::Other(format!("Unknown read grantee kind: {other}"))),
    }
}

// ─── The human's side (Tauri commands) ───────────────────────────────────────

/// "Allow here": the agent may use this browser on the site it shows now, or not with `None`. The
/// origin comes from the webview itself, never from the caller.
pub fn set_read_grant<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    grantee: Option<Grantee>,
) -> Result<Option<ReadGrantView>, AppError> {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    let Some(grantee) = grantee else {
        targets(app).revoke_read(&label);
        return Ok(None);
    };
    let webview = app
        .get_webview(&label)
        .ok_or_else(|| AppError::Other("This browser is not open.".into()))?;
    let page = crate::browser_page_guard::page_url(&webview).ok_or_else(|| AppError::Other("This browser has no page yet.".into()))?;
    let grant = targets(app)
        .grant_read(&label, grantee, &page)
        .ok_or_else(|| AppError::Other("This page has no site to share.".into()))?;
    let _ = app.emit_to(window.label(), READ_GRANT_EVENT, json!({ "label": label, "allowed": true, "origin": grant.origin }));
    Ok(Some(ReadGrantView::new(&label, &grant)))
}

pub fn read_grant<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>) -> Option<ReadGrantView> {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    targets(app).read_grant(&label).map(|grant| ReadGrantView::new(&label, &grant))
}

/// A Preview committed a page. A grant for another site ends, and its window hears why.
pub(crate) fn page_committed<R: Runtime>(webview: &Webview<R>, page: &Url) {
    let label = webview.label();
    if targets(webview).committed_page(label, page).is_some() {
        let _ = webview.emit_to(
            webview.window().label(),
            READ_GRANT_EVENT,
            json!({ "label": label, "allowed": false, "reason": "other-site", "origin": origin_of(page) }),
        );
    }
}

// ─── The agent's side (sidecar routes) ───────────────────────────────────────

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReadCommand {
    Snapshot,
    Search,
    Logs,
    /// What one element looks like (`element-inspect.js`).
    Inspect,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadRequest {
    #[serde(default)]
    pub target: Option<String>,
    pub command: ReadCommand,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub max_results: Option<usize>,
    #[serde(default)]
    pub kinds: Option<Vec<String>>,
    #[serde(default)]
    pub since: Option<i64>,
    /// For `inspect`: `{ref | label | selector, styles?}`.
    #[serde(default)]
    pub element: Option<Value>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

impl ReadRequest {
    pub fn new(command: ReadCommand) -> Self {
        Self { target: None, command, query: None, max_results: None, kinds: None, since: None, element: None, timeout_ms: None }
    }
}

pub async fn read<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    req: ReadRequest,
) -> Result<Value, Refused> {
    let admitted = admit(app, reader, pane_name, req.target.as_deref(), Need::Read).await?;
    let (label, webview, page) = (admitted.label, admitted.webview, admitted.page);
    let rpc = app
        .try_state::<PageRpc>()
        .map(|rpc| rpc.inner().clone())
        .ok_or_else(|| (StatusCode::SERVICE_UNAVAILABLE, "Page replies are not set up.".into()))?;
    let _reading = Working::start(app, &label);
    let budget = crate::api_server::handlers::browser::resolve_capture_timeout(req.timeout_ms);
    let base = json!({ "ok": true, "target": label, "url": page.to_string() });
    match req.command {
        ReadCommand::Snapshot => snapshot(&webview, &rpc, budget, req.timeout_ms, base).await,
        ReadCommand::Search => {
            let query = req.query.as_deref().map(str::trim).unwrap_or_default();
            if query.is_empty() {
                return Err((StatusCode::BAD_REQUEST, "query is required".into()));
            }
            let max = req.max_results.unwrap_or(12).clamp(1, 50);
            let found = ask_page(&webview, &rpc, budget, |id| {
                crate::canvas_browser_snapshot::search_script(id, query, max)
            }, crate::canvas_browser_snapshot::search_from_payload)
            .await?;
            Ok(with(base, "search", found))
        }
        ReadCommand::Logs => {
            let kinds = req.kinds.clone().unwrap_or_default();
            let logs = ask_page(&webview, &rpc, budget, |id| {
                crate::canvas_browser_snapshot::logs_script(id, &kinds, req.since)
            }, crate::canvas_browser_snapshot::logs_from_payload)
            .await?;
            Ok(with(base, "logs", logs))
        }
        ReadCommand::Inspect => {
            let element = req.element.unwrap_or_else(|| json!({}));
            let mut found = page_call(&webview, &rpc, budget, |id| {
                let request = serde_json::to_string(id).unwrap_or_default();
                page_script(id, &format!("(() => {{ {ELEMENT_JS}\nreturn globalThis.__lotusElement.run({request}, {element}); }})()"))
            })
            .await?;
            if let Some(error) = found.get("error").and_then(Value::as_str) {
                return Ok(json!({ "ok": false, "error": error, "target": label, "url": page.to_string() }));
            }
            let mut out = base;
            for key in ["total", "viewport", "elements"] {
                out[key] = found[key].take();
            }
            Ok(out)
        }
    }
}

fn with(mut base: Value, key: &str, value: Value) -> Value {
    base[key] = value;
    base
}

/// Runs one in-page script and waits for its reply, which comes back through the Preview's
/// navigation hook keyed by this webview's label.
// ─── The human's side: the Preview's problems panel (#375) ──────────────────────

/// The page's console, errors and requests after `since`, for the human's own panel. Not an agent
/// read: no grant is asked, and no "reading" mark is shown.
pub async fn human_page_logs<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>, since: Option<i64>) -> Result<Value, AppError> {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    let webview = app.get_webview(&label).ok_or_else(|| AppError::Other("No page is open".into()))?;
    let rpc = app
        .try_state::<PageRpc>()
        .map(|rpc| rpc.inner().clone())
        .ok_or_else(|| AppError::Other("Page replies are not set up.".into()))?;
    ask_page(&webview, &rpc, Duration::from_millis(1500), |id| {
        crate::canvas_browser_snapshot::logs_script(id, &[], since)
    }, crate::canvas_browser_snapshot::logs_from_payload)
    .await
    .map_err(|(_, message)| AppError::Other(message))
}

/// The text the human selected on the shown page (#377); empty when nothing is selected.
pub async fn human_page_selection<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>) -> Result<Value, AppError> {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    let webview = app.get_webview(&label).ok_or_else(|| AppError::Other("No page is open".into()))?;
    let rpc = app
        .try_state::<PageRpc>()
        .map(|rpc| rpc.inner().clone())
        .ok_or_else(|| AppError::Other("Page replies are not set up.".into()))?;
    ask_page(&webview, &rpc, Duration::from_millis(800), |id| {
        crate::canvas_browser_snapshot::selection_script(id)
    }, crate::canvas_browser_snapshot::selection_from_payload)
    .await
    .map_err(|(_, message)| AppError::Other(message))
}

async fn ask_page<R: Runtime>(
    webview: &Webview<R>,
    rpc: &PageRpc,
    budget: Duration,
    script: impl FnOnce(&str) -> String,
    parse: fn(&str, &str) -> Option<Value>,
) -> Result<Value, Refused> {
    let call = rpc.call(webview.label());
    let id = call.id().to_string();
    webview
        .eval(script(&id))
        .map_err(|err| (StatusCode::SERVICE_UNAVAILABLE, err.to_string()))?;
    call.reply(budget).await.and_then(|payload| parse(&payload, &id)).ok_or_else(|| {
        (
            StatusCode::GATEWAY_TIMEOUT,
            format!("The page did not answer within {}ms.", budget.as_millis()),
        )
    })
}

async fn snapshot<R: Runtime>(
    webview: &Webview<R>,
    rpc: &PageRpc,
    budget: Duration,
    timeout_ms: Option<u64>,
    base: Value,
) -> Result<Value, Refused> {
    let label = webview.label().to_string();
    let shot_budget = crate::canvas_browser_screenshot::resolve_screenshot_timeout(timeout_ms);
    let image = match crate::canvas_browser_screenshot::capture_webview_png(webview, shot_budget).await {
        Ok(png) => crate::api_server::handlers::browser::persist_screenshot_png(&label, &png)
            .map_err(|err| eprintln!("[browser-read] screenshot persist failed: {err}"))
            .ok(),
        Err(err) => {
            eprintln!("[browser-read] screenshot skipped for {label}: {err}");
            None
        }
    };
    let ax = ask_page(
        webview,
        rpc,
        budget,
        |id| crate::canvas_browser_snapshot::snapshot_script(id),
        crate::canvas_browser_snapshot::snapshot_from_payload,
    )
    .await
    .ok();
    if ax.is_none() && image.is_none() {
        return Err((
            StatusCode::GATEWAY_TIMEOUT,
            "The browser gave neither a screenshot nor a page snapshot. It may be hidden.".into(),
        ));
    }
    let mut out = with(
        base,
        "snapshot",
        ax.unwrap_or_else(|| json!({ "note": "The page text was not available this time. The screenshot shows the page." })),
    );
    if let Some((path, meta)) = image {
        out["imagePath"] = json!(path);
        out["image"] = serde_json::to_value(meta).unwrap_or(Value::Null);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grantee_kinds() {
        assert_eq!(grantee_from("chat", "t1").unwrap(), Grantee::Chat("t1".into()));
        assert_eq!(grantee_from("workspace", "w").unwrap(), Grantee::Workspace("w".into()));
        assert_eq!(grantee_from("terminal", "t").unwrap(), Grantee::Terminal("t".into()));
        assert!(grantee_from("canvas", "w").is_err());
        assert!(grantee_from("chat", " ").is_err());
    }
}
