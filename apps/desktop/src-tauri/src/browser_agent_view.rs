//! The agent changes how the browser next to it shows the page: a device size (Desktop, Tablet,
//! Mobile, or Auto to fill the panel), turned on its side, or a zoom (Lotus Task #373). The same
//! controls as the bar's view strip, so the human sees the same chip the bar would show.
//!
//! The view belongs to the frontend, which sizes the native page: Lotus asks the bar to take it
//! (`VIEW_EVENT`) and waits for the bar to say what it now shows (`browser_preview_agent_view_done`).

use std::collections::HashMap;
use std::sync::Mutex;

use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::sync::oneshot;
use tokio::time::Duration;

use crate::browser_agent::{admit, Admitted, Refused};
use crate::browser_agent_nav::Status;
use crate::browser_agent_policy::Need;
use crate::browser_targets::Reader;

/// To every window: browser `label` should show `{mode, rotated, zoom}`; answer `id`.
pub const VIEW_EVENT: &str = "browser-preview-agent-view";

/// How long the bar has to take the new view.
pub(crate) const VIEW_WAIT: Duration = Duration::from_secs(4);

pub const MODES: &[&str] = &["auto", "desktop", "tablet", "mobile"];
/// The bar's own zoom range.
const MIN_ZOOM: f64 = 0.5;
const MAX_ZOOM: f64 = 2.0;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewRequest {
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub rotated: Option<bool>,
    #[serde(default)]
    pub zoom: Option<f64>,
}

/// The bar's answers, by request id.
#[derive(Default)]
pub struct ViewReplies(Mutex<HashMap<String, oneshot::Sender<Value>>>);

impl ViewReplies {
    pub(crate) fn open(&self, id: &str) -> oneshot::Receiver<Value> {
        let (tx, rx) = oneshot::channel();
        self.0.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), tx);
        rx
    }

    pub(crate) fn close(&self, id: &str) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    }

    /// The bar's answer to `id`; false when nobody waits for it any more.
    pub fn deliver(&self, id: &str, reply: Value) -> bool {
        let waiting = self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        waiting.is_some_and(|tx| tx.send(reply).is_ok())
    }
}

/// What the bar is asked to change, checked before any browser is touched. Absent fields stay.
pub(crate) fn checked(req: &ViewRequest) -> Result<Value, Refused> {
    let bad = |why: String| Err((StatusCode::BAD_REQUEST, why));
    if req.mode.is_none() && req.rotated.is_none() && req.zoom.is_none() {
        return bad("Give mode, rotated or zoom.".into());
    }
    let mode = req.mode.as_deref().map(str::trim).map(str::to_ascii_lowercase);
    if let Some(mode) = &mode {
        if !MODES.contains(&mode.as_str()) {
            return bad(format!("mode must be one of {}.", MODES.join(", ")));
        }
    }
    if let Some(zoom) = req.zoom {
        if !zoom.is_finite() || !(MIN_ZOOM..=MAX_ZOOM).contains(&zoom) {
            return bad(format!("zoom must be between {MIN_ZOOM} and {MAX_ZOOM} (1 is 100%)."));
        }
        if mode.as_deref().is_some_and(|m| m != "auto") {
            return bad("zoom works in auto only: a device size fits itself to the panel.".into());
        }
    }
    if req.rotated == Some(true) && mode.as_deref() == Some("auto") {
        return bad("rotated needs a device size (desktop, tablet or mobile).".into());
    }
    Ok(json!({ "mode": mode, "rotated": req.rotated, "zoom": req.zoom }))
}

pub async fn set_view<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    req: ViewRequest,
) -> Result<Value, Refused> {
    let change = checked(&req)?;
    let Admitted { label, agent, .. } = admit(app, reader, pane_name, req.target.as_deref(), Need::Act).await?;
    if !crate::browser_agent::agents(app).bound(&label).is_some_and(|b| b.on_screen()) {
        return Err((StatusCode::CONFLICT, "The human does not look at this page now, and only a page on screen can change its size. The page still works; ask the human to open its tab in the Preview.".into()));
    }
    let _status = Status::start(app, &label, &agent, "changing the view");
    let replies = app.state::<ViewReplies>();
    let id = uuid::Uuid::new_v4().to_string();
    let reply = replies.open(&id);
    let _ = app.emit(VIEW_EVENT, json!({ "label": label, "id": id, "view": change }));
    let answer = tokio::time::timeout(VIEW_WAIT, reply).await.ok().and_then(Result::ok);
    replies.close(&id);
    let Some(answer) = answer else {
        return Err((StatusCode::SERVICE_UNAVAILABLE, "The browser did not take the new view. Is it on screen?".into()));
    };
    if let Some(error) = answer.get("error").and_then(Value::as_str) {
        return Err((StatusCode::CONFLICT, error.to_string()));
    }
    Ok(json!({
        "ok": true,
        "target": label,
        "view": answer,
        "note": "The page now lays out at this size. Take a snapshot to see it.",
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(mode: Option<&str>, rotated: Option<bool>, zoom: Option<f64>) -> ViewRequest {
        ViewRequest { target: None, mode: mode.map(str::to_string), rotated, zoom }
    }

    #[test]
    fn takes_a_mode_a_turn_or_a_zoom() {
        assert_eq!(checked(&req(Some("Mobile"), None, None)).unwrap()["mode"], "mobile");
        assert_eq!(checked(&req(Some("tablet"), Some(true), None)).unwrap()["rotated"], true);
        assert_eq!(checked(&req(None, None, Some(1.25))).unwrap()["zoom"], 1.25);
        assert_eq!(checked(&req(Some("auto"), None, Some(0.5))).unwrap()["zoom"], 0.5);
    }

    #[test]
    fn refuses_what_the_bar_cannot_show() {
        for bad in [
            req(None, None, None),
            req(Some("watch"), None, None),
            req(None, None, Some(3.0)),
            req(None, None, Some(f64::NAN)),
            req(Some("mobile"), None, Some(1.5)),
            req(Some("auto"), Some(true), None),
        ] {
            assert_eq!(checked(&bad).unwrap_err().0, StatusCode::BAD_REQUEST, "{bad:?}");
        }
    }

    #[test]
    fn an_answer_reaches_only_the_request_that_waits() {
        let replies = ViewReplies::default();
        let mut rx = replies.open("a");
        assert!(!replies.deliver("b", json!({})));
        assert!(replies.deliver("a", json!({ "mode": "mobile" })));
        assert_eq!(rx.try_recv().unwrap()["mode"], "mobile");
        assert!(!replies.deliver("a", json!({})));
    }
}
