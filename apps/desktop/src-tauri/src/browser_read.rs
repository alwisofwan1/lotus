//! Agents read a Chat or Code browser the human shared with them (audit step 7, read only).
//!
//! The human turns reading on per browser with the eye in its bar. The grant covers the site the
//! page was on and ends by itself when the browser commits a page from another site (decided
//! 2026-12-01, option A). An agent never acts here: no click, no typing, no navigation.
//!
//! Who asks is what the MCP sidecar says (`LOTUS_CHAT_THREAD_ID`, or `LOTUS_PANE_ID` → the pane's
//! Code workspace), the same trust every `/v1` route of the sidecar server has today.

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, Url, Webview, Window};
use tokio::time::Duration;

use crate::browser_page_rpc::PageRpc;
use crate::browser_preview::{embedded_browser_preview_slot_label, targets};
use crate::browser_targets::{origin_of, Grantee, ReadGrant, Reader};
use crate::error::AppError;

/// To the browser's window: a grant began or ended. `{label, allowed, reason?, origin?}`.
pub const READ_GRANT_EVENT: &str = "browser-preview-read-grant";
/// To every window: an agent reads this browser now. `{label, active}`.
pub const READING_EVENT: &str = "browser-preview-reading";

pub const NOT_SHARED: &str = "The browser in this chat is not shared with you. Ask the human to \
click the eye in the browser bar (\"Let the agent read this page\").";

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
        };
        Self { label: label.to_string(), grantee_kind, grantee_id, origin: grant.origin.clone() }
    }
}

pub fn grantee_from(kind: &str, id: &str) -> Result<Grantee, AppError> {
    let id = id.trim();
    if id.is_empty() {
        return Err(AppError::Other("A read grant needs a chat or workspace id.".into()));
    }
    match kind {
        "chat" => Ok(Grantee::Chat(id.to_string())),
        "workspace" => Ok(Grantee::Workspace(id.to_string())),
        other => Err(AppError::Other(format!("Unknown read grantee kind: {other}"))),
    }
}

// ─── The human's side (Tauri commands) ───────────────────────────────────────

/// Turns reading on for `grantee` on the site the browser shows now, or off with `None`. The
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
    let page = webview.url().map_err(|err| AppError::Other(err.to_string()))?;
    let grant = targets(app)
        .grant_read(&label, grantee, &page)
        .ok_or_else(|| AppError::Other("This page has no site to share.".into()))?;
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadableTarget {
    /// What the agent passes back as `target`.
    pub id: String,
    pub surface: &'static str,
    pub origin: String,
    pub url: Option<String>,
}

pub fn readable_targets<R: Runtime>(app: &AppHandle<R>, reader: &Reader) -> Vec<ReadableTarget> {
    targets(app)
        .readable_by(reader)
        .into_iter()
        .map(|(label, grant)| ReadableTarget {
            url: app.get_webview(&label).and_then(|w| w.url().ok()).map(|u| u.to_string()),
            surface: match grant.grantee {
                Grantee::Chat(_) => "chat",
                Grantee::Workspace(_) => "code",
            },
            origin: grant.origin,
            id: label,
        })
        .collect()
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ReadCommand {
    Snapshot,
    Search,
    Logs,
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
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

type Refused = (StatusCode, String);

/// Which shared browser a read goes to: the one named, or the only one there is.
pub fn choose_target(readable: &[(String, ReadGrant)], asked: Option<&str>) -> Result<String, Refused> {
    let asked = asked.map(str::trim).filter(|t| !t.is_empty());
    match (asked, readable) {
        (_, []) => Err((StatusCode::FORBIDDEN, NOT_SHARED.into())),
        (Some(asked), _) => readable
            .iter()
            .find(|(label, _)| label == asked)
            .map(|(label, _)| label.clone())
            .ok_or_else(|| (StatusCode::FORBIDDEN, NOT_SHARED.into())),
        (None, [(label, _)]) => Ok(label.clone()),
        (None, many) => Err((
            StatusCode::CONFLICT,
            format!(
                "More than one browser is shared with you. Name one as `target`: {}.",
                many.iter().map(|(label, _)| label.as_str()).collect::<Vec<_>>().join(", ")
            ),
        )),
    }
}

/// Lights the browser's reading dot for as long as a read runs, on every return path.
struct Reading<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    label: String,
}

impl<'a, R: Runtime> Reading<'a, R> {
    fn start(app: &'a AppHandle<R>, label: &str) -> Self {
        let _ = app.emit(READING_EVENT, json!({ "label": label, "active": true }));
        Self { app, label: label.to_string() }
    }
}

impl<R: Runtime> Drop for Reading<'_, R> {
    fn drop(&mut self) {
        let _ = self.app.emit(READING_EVENT, json!({ "label": self.label, "active": false }));
    }
}

pub async fn read<R: Runtime>(app: &AppHandle<R>, reader: &Reader, req: ReadRequest) -> Result<Value, Refused> {
    let readable = targets(app).readable_by(reader);
    let label = choose_target(&readable, req.target.as_deref())?;
    let Some(webview) = app.get_webview(&label) else {
        targets(app).revoke_read(&label);
        return Err((StatusCode::NOT_FOUND, "That browser is closed.".into()));
    };
    // The grant is for one site. Check the page the browser shows now, not the last commit seen.
    let page = webview.url().map_err(|err| (StatusCode::SERVICE_UNAVAILABLE, err.to_string()))?;
    let grant = readable.iter().find(|(l, _)| *l == label).map(|(_, g)| g.clone()).expect("chosen above");
    if origin_of(&page).as_deref() != Some(grant.origin.as_str()) {
        page_committed(&webview, &page);
        return Err((StatusCode::FORBIDDEN, NOT_SHARED.into()));
    }
    let rpc = app
        .try_state::<PageRpc>()
        .map(|rpc| rpc.inner().clone())
        .ok_or_else(|| (StatusCode::SERVICE_UNAVAILABLE, "Page replies are not set up.".into()))?;
    let _reading = Reading::start(app, &label);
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
                crate::canvas_browser_snapshot::search_script(id, query, max, &label)
            }, crate::canvas_browser_snapshot::search_from_payload)
            .await?;
            Ok(with(base, "search", found))
        }
        ReadCommand::Logs => {
            let kinds = req.kinds.clone().unwrap_or_default();
            let logs = ask_page(&webview, &rpc, budget, |id| {
                crate::canvas_browser_snapshot::logs_script(id, &kinds, req.since, &label)
            }, crate::canvas_browser_snapshot::logs_from_payload)
            .await?;
            Ok(with(base, "logs", logs))
        }
    }
}

fn with(mut base: Value, key: &str, value: Value) -> Value {
    base[key] = value;
    base
}

/// Runs one in-page script and waits for its reply, which comes back through the Preview's
/// navigation hook keyed by this webview's label.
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
        |id| crate::canvas_browser_snapshot::snapshot_script(id, &label),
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

    fn grant(origin: &str) -> ReadGrant {
        ReadGrant { grantee: Grantee::Chat("c".into()), origin: origin.into() }
    }

    #[test]
    fn nothing_shared_is_refused_with_the_way_to_share() {
        let (status, text) = choose_target(&[], None).unwrap_err();
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert!(text.contains("click the eye"));
    }

    #[test]
    fn the_only_shared_browser_is_the_default() {
        let one = vec![("a".to_string(), grant("http://localhost:3000"))];
        assert_eq!(choose_target(&one, None).unwrap(), "a");
        assert_eq!(choose_target(&one, Some(" a ")).unwrap(), "a");
        assert_eq!(choose_target(&one, Some("b")).unwrap_err().0, StatusCode::FORBIDDEN);
    }

    #[test]
    fn two_shared_browsers_need_a_name() {
        let two = vec![("a".to_string(), grant("http://x")), ("b".to_string(), grant("http://y"))];
        let (status, text) = choose_target(&two, None).unwrap_err();
        assert_eq!(status, StatusCode::CONFLICT);
        assert!(text.contains("a, b"));
        assert_eq!(choose_target(&two, Some("b")).unwrap(), "b");
    }

    #[test]
    fn grantee_kinds() {
        assert_eq!(grantee_from("chat", "t1").unwrap(), Grantee::Chat("t1".into()));
        assert_eq!(grantee_from("workspace", "w").unwrap(), Grantee::Workspace("w".into()));
        assert!(grantee_from("canvas", "w").is_err());
        assert!(grantee_from("chat", " ").is_err());
    }
}
