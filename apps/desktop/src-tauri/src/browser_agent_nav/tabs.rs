//! An agent looks at, opens, shows and closes the tabs of the browser next to it
//! (`lotus_browser_tabs`, mockups/browser-tabs-agent.html).
//!
//! The frontend keeps the tabs (`modules/browser/store/agent-tabs.ts`), so Lotus asks it
//! ([`TABS_EVENT`]) and the pages open as every other page of an agent does (`navigate`). Decided
//! 2026-12-25: an agent may manage all tabs, the human's too. Those come back with Undo.

use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::time::{Duration, Instant};

use super::{address, background, navigate, show, Home, NavRequest, OPEN_WAIT, POLL};
use crate::browser_agent::{agents, has_bar, Refused};
use crate::browser_agent_policy::{self as policy, gate, Gate, Need, PAUSED};
use crate::browser_agent_view::ViewReplies;
use crate::browser_pages::PageId;
use crate::browser_preview::{embedded_browser_preview_slot_label, targets};
use crate::browser_targets::{Grantee, Reader};

/// To every window: what an agent wants with its tabs; answer `id`.
pub const TABS_EVENT: &str = "browser-preview-agent-tabs";
/// How long a tab that slept has to load its page when it is shown.
const WAKE_WAIT: Duration = Duration::from_secs(4);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TabsAction {
    List,
    New,
    Select,
    Close,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TabsRequest {
    pub action: TabsAction,
    /// `new`: the page to open there.
    #[serde(default)]
    pub url: Option<String>,
    /// `select` (one) and `close`: ids from `list`.
    #[serde(default)]
    pub tabs: Vec<String>,
    /// `new`: leave the human on the tab they look at.
    #[serde(default)]
    pub background: bool,
    #[serde(default)]
    pub wait_ms: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tab {
    slot: String,
    page: Option<PageId>,
    url: Option<String>,
    title: String,
    owner: String,
    on_screen: bool,
    asleep: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
struct Told {
    error: Option<String>,
    slot: Option<String>,
    #[serde(default)]
    closed: u64,
    #[serde(default)]
    tabs: Vec<Tab>,
}

fn label_of(slot: &str) -> String {
    embedded_browser_preview_slot_label(background::WINDOW, Some(slot))
}

fn seen(tabs: &[Tab]) -> Value {
    tabs.iter()
        .map(|tab| json!({ "id": label_of(&tab.slot), "title": tab.title, "url": tab.url, "owner": tab.owner, "onScreen": tab.on_screen, "asleep": tab.asleep }))
        .collect()
}

/// Whose agent asks, as a browser is bound to it.
pub(super) fn grantee(reader: &Reader) -> Option<Grantee> {
    let chat = reader.chat.clone().map(Grantee::Chat);
    chat.or_else(|| reader.workspace.clone().map(Grantee::Workspace))
}

/// Asks the frontend, which keeps the tabs. The agent may use every tab it is told of.
async fn ask_ui<R: Runtime>(app: &AppHandle<R>, reader: &Reader, agent: &str, action: &str, slots: &[&str], show: bool) -> Result<Told, Refused> {
    let none = || (StatusCode::CONFLICT, "Lotus could not open a browser next to you. Ask the human to open a Browser pane in your workspace.".to_string());
    let grantee = grantee(reader).ok_or_else(none)?;
    let id = uuid::Uuid::new_v4().to_string();
    let replies = app.state::<ViewReplies>();
    let reply = replies.open(&id);
    let _ = app.emit(
        TABS_EVENT,
        json!({ "id": id, "chat": reader.chat, "workspace": reader.workspace, "paneId": reader.pane, "agent": agent, "action": action, "slots": slots, "show": show }),
    );
    let answer = tokio::time::timeout(OPEN_WAIT, reply).await.ok().and_then(Result::ok);
    replies.close(&id);
    let told: Told = answer.and_then(|answer| serde_json::from_value(answer).ok()).ok_or_else(none)?;
    if let Some(error) = told.error {
        return Err((StatusCode::CONFLICT, error));
    }
    for tab in &told.tabs {
        if let Some(pages) = crate::browser_pages::pages(app) {
            pages.know(background::WINDOW, &tab.slot, tab.page.clone());
        }
        agents(app).bind_unseen(&label_of(&tab.slot), grantee.clone(), agent);
    }
    Ok(told)
}

/// The tab in Code this agent's pages open in, made now when it has none.
pub(super) async fn own<R: Runtime>(app: &AppHandle<R>, reader: &Reader, agent: &str) -> Result<String, Refused> {
    let told = ask_ui(app, reader, agent, "own", &[], false).await?;
    let label = label_of(&told.slot.ok_or((StatusCode::SERVICE_UNAVAILABLE, "The browser gave you no tab.".to_string()))?);
    wait_for_bar(app, &label, background::CHAT_BAR_WAIT).await;
    Ok(label)
}

/// A bar binds a moment after its tab is there; with none in time, the page opens without it.
async fn wait_for_bar<R: Runtime>(app: &AppHandle<R>, label: &str, budget: Duration) {
    let deadline = Instant::now() + budget;
    while !has_bar(app, label) && Instant::now() < deadline {
        tokio::time::sleep(POLL).await;
    }
}

pub async fn manage<R: Runtime>(app: &AppHandle<R>, reader: &Reader, pane_name: Option<String>, home: Home, req: TabsRequest) -> Result<Value, Refused> {
    let need = if req.action == TabsAction::List { Need::Read } else { Need::Act };
    if let Gate::Refuse(why) = gate(policy::load().mode, need, true, true, false) {
        return Err((StatusCode::FORBIDDEN, why.into()));
    }
    let agent = pane_name.clone().or_else(|| home.name.clone()).unwrap_or_else(|| "Agent".into());
    let slots: Vec<&str> = req.tabs.iter().filter_map(|label| background::slot_of(label.trim())).collect();
    match req.action {
        TabsAction::List => Ok(json!({ "ok": true, "tabs": seen(&ask_ui(app, reader, &agent, "list", &[], false).await?.tabs) })),
        TabsAction::New => open(app, reader, pane_name, &agent, home, req).await,
        TabsAction::Select => {
            let [slot] = slots[..] else {
                return Err((StatusCode::BAD_REQUEST, "Give one id in `tabs`. Take it from action \"list\".".into()));
            };
            let told = ask_ui(app, reader, &agent, "select", &[slot], true).await?;
            let label = label_of(&told.slot.ok_or_else(unknown)?);
            show(app, reader, reader.pane.as_deref());
            let page = told.tabs.iter().any(|tab| label_of(&tab.slot) == label && tab.url.is_some());
            let loaded = !page || targets(app).wait_until_open(&label, WAKE_WAIT).await;
            Ok(json!({ "ok": true, "target": label, "loaded": loaded, "tabs": seen(&told.tabs), "note": "The human sees this tab now. Name it as `target` to work in it." }))
        }
        TabsAction::Close => {
            if slots.is_empty() {
                return Err((StatusCode::BAD_REQUEST, "Give the ids to close in `tabs`. Take them from action \"list\".".into()));
            }
            // The human is in the middle of something there.
            if slots.iter().any(|slot| agents(app).bound(&label_of(slot)).is_some_and(|bound| bound.paused)) {
                return Err((StatusCode::FORBIDDEN, PAUSED.into()));
            }
            let told = ask_ui(app, reader, &agent, "close", &slots, false).await?;
            if told.closed == 0 {
                return Err(unknown());
            }
            Ok(json!({ "ok": true, "closed": told.closed, "tabs": seen(&told.tabs) }))
        }
    }
}

fn unknown() -> Refused {
    (StatusCode::NOT_FOUND, "There is no such tab. It may be closed: take the ids from action \"list\" again.".into())
}

async fn open<R: Runtime>(app: &AppHandle<R>, reader: &Reader, pane_name: Option<String>, agent: &str, home: Home, req: TabsRequest) -> Result<Value, Refused> {
    let raw = req.url.as_deref().map(str::trim).filter(|url| !url.is_empty());
    // Checked before there is a tab for it; "/login" is of the page the agent works on now.
    let url = raw.map(|raw| address(app, reader, &home, raw, None)).transpose()?;
    let told = ask_ui(app, reader, agent, "new", &[], !req.background).await?;
    let slot = told.slot.ok_or((StatusCode::SERVICE_UNAVAILABLE, "The browser gave you no tab.".to_string()))?;
    let label = label_of(&slot);
    if !req.background {
        show(app, reader, reader.pane.as_deref());
    }
    let Some(url) = url else {
        return Ok(json!({ "ok": true, "target": label, "tabs": seen(&told.tabs) }));
    };
    wait_for_bar(app, &label, background::CHAT_BAR_WAIT).await;
    let go = NavRequest { target: Some(label.clone()), url: Some(url.to_string()), history: None, wait_ms: req.wait_ms };
    let done = navigate(app, reader, reader.pane.as_deref(), pane_name, home, go).await;
    // The human said no, or nothing answers there: an empty tab is of no use to them.
    if done.is_err() && app.get_webview(&label).is_none() {
        let _ = ask_ui(app, reader, agent, "drop", &[&slot], false).await;
    }
    done.map(|mut out| {
        out["note"] = json!(format!("This tab is the human's. Name it as `target` to work in it. {}", out["note"].as_str().unwrap_or_default()));
        out
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tab_is_named_by_its_browser() {
        let told: Told = serde_json::from_value(json!({
            "slot": "code-p1-t2", "closed": 0,
            "tabs": [{ "slot": "code-p1-t2", "page": { "place": "code", "id": "p1", "agent": false }, "url": null, "title": "New tab", "owner": "human", "onScreen": true, "asleep": false }],
        }))
        .unwrap();
        let tabs = seen(&told.tabs);
        assert_eq!(tabs[0]["id"], "lotus-browser-embed-main--code-p1-t2");
        assert_eq!(background::slot_of(tabs[0]["id"].as_str().unwrap()), Some("code-p1-t2"));
        assert_eq!(tabs[0]["onScreen"], true);
    }

    #[test]
    fn an_agent_outside_chat_and_code_has_no_tabs() {
        assert_eq!(grantee(&Reader::default()), None);
        let both = Reader { chat: Some("c".into()), workspace: Some("w".into()), pane: Some("p".into()) };
        assert_eq!(grantee(&both), Some(Grantee::Chat("c".into())));
    }

    #[test]
    fn a_request_needs_only_its_action() {
        let req: TabsRequest = serde_json::from_value(json!({ "action": "list" })).unwrap();
        assert!(req.action == TabsAction::List && req.tabs.is_empty() && !req.background);
        assert!(serde_json::from_value::<TabsRequest>(json!({ "action": "steal" })).is_err());
    }
}
