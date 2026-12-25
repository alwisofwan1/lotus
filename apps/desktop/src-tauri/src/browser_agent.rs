//! The agent of a Chat or a Code workspace uses the browser next to it (audit step 7b).
//!
//! A Preview is bound to the agent(s) it sits beside when the frontend mounts it, so an agent never
//! needs a click to start. What it may do there comes from Settings (`browser_agent_policy`):
//! trusted sites go without a question, any other site asks once in the browser bar, and
//! passwords, payments and files ask every time. The human can pause the agent with the eye.
//!
//! Who asks is what the MCP sidecar says (`LOTUS_CHAT_THREAD_ID`, or `LOTUS_PANE_ID` → the pane's
//! Code workspace), the same trust every `/v1` route of the sidecar server has today.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, MutexGuard};

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, Url, Webview, Window};
use tokio::sync::{oneshot, Notify};
use tokio::time::Duration;

use crate::browser_agent_policy::{self as policy, gate, Gate, Mode, Need, Sensitive};
use crate::browser_page_rpc::PageRpc;
use crate::browser_preview::{embedded_browser_preview_slot_label, targets};
use crate::browser_targets::{origin_of, Grantee, Reader};
use crate::error::AppError;

/// To the browser's window: the agent wants an answer. See [`AskView`].
pub const ASK_EVENT: &str = "browser-preview-agent-ask";
/// To the browser's window: a question was answered or timed out. `{id, label}`.
pub const ASK_DONE_EVENT: &str = "browser-preview-agent-ask-done";
/// How long a question waits for the human.
pub const ASK_TIMEOUT: Duration = Duration::from_secs(120);

pub const NOT_SHARED: &str = "No Lotus browser is open next to you. Open a page with \
lotus_browser_navigate first. For automated tests, use Playwright instead.";

pub type Refused = (StatusCode, String);

/// The agent(s) a Preview sits beside, as the frontend said when it mounted the Preview.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bound {
    pub grantee: Grantee,
    /// What the cursor says when no pane names the agent (a chat's agent).
    pub name: String,
    pub paused: bool,
    /// Its bar is in the window now, so a question has somewhere to show.
    pub mounted: bool,
    /// ...but the human looks at another tab of the chat (`tabs`).
    pub aside: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Answer {
    Deny,
    /// This action only (a password, payment or file step).
    Once,
    /// This site, until the browser leaves it. "Trust site" also answers this: the frontend adds
    /// the site to Settings itself, through the same writer the Settings page uses.
    Here,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AskKind {
    Site,
    Sensitive,
    /// The agent wants to open a site that is not trusted (`lotus_browser_navigate`).
    Open,
}

/// One question in the browser bar.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AskView {
    pub id: String,
    pub label: String,
    pub kind: AskKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sensitive: Option<Sensitive>,
    /// "read and act on github.com", "type in the Password field".
    pub what: String,
    pub why: String,
    pub site: Option<String>,
    pub agent: String,
}

struct PendingAsk {
    view: AskView,
    reply: oneshot::Sender<Answer>,
}

#[derive(Default)]
struct Inner {
    bound: HashMap<String, Bound>,
    asks: HashMap<String, PendingAsk>,
    /// Agents' own tabs whose page was closed under them (`tabs::pick`).
    lost: HashSet<String>,
    /// Woken when a browser starts loading a page: an action that moved the page is done.
    page_starts: HashMap<String, Arc<Notify>>,
}

/// Managed as Tauri state.
#[derive(Default)]
pub struct BrowserAgents(Mutex<Inner>);

impl BrowserAgents {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn bind(&self, label: &str, bound: Option<(Grantee, String)>) {
        let mut inner = self.lock();
        match bound {
            None => {
                inner.bound.remove(label);
            }
            Some((grantee, name)) => {
                // Same agent again (a re-render): keep its pause.
                let paused = inner.bound.get(label).filter(|b| b.grantee == grantee).is_some_and(|b| b.paused);
                inner.bound.insert(label.to_string(), Bound { grantee, name, paused, mounted: true, aside: false });
            }
        }
    }

    /// The bar is gone. A chat keeps its page, so its agent goes on in it, with the same pause;
    /// `has_page` false, or a Code pane, ends the binding.
    pub fn unmount(&self, label: &str, has_page: bool) {
        let mut inner = self.lock();
        match inner.bound.get_mut(label) {
            Some(bound) if has_page && matches!(bound.grantee, Grantee::Chat(_)) => bound.mounted = false,
            _ => {
                inner.bound.remove(label);
            }
        }
    }

    /// Lotus made this page itself, with no bar. A bar that is there already stays as it is.
    pub fn bind_unseen(&self, label: &str, grantee: Grantee, name: &str) {
        let bound = Bound { grantee, name: name.to_string(), paused: false, mounted: false, aside: false };
        self.lock().bound.entry(label.to_string()).or_insert(bound);
    }

    pub fn bound(&self, label: &str) -> Option<Bound> {
        self.lock().bound.get(label).cloned()
    }

    pub fn set_paused(&self, label: &str, paused: bool) -> bool {
        match self.lock().bound.get_mut(label) {
            Some(bound) => {
                bound.paused = paused;
                true
            }
            None => false,
        }
    }

    /// Labels bound to `reader`, sorted.
    pub fn shared_with(&self, reader: &Reader) -> Vec<String> {
        let mut labels: Vec<String> = self
            .lock()
            .bound
            .iter()
            .filter(|(_, b)| match &b.grantee {
                Grantee::Chat(id) => reader.chat.as_deref() == Some(id.as_str()),
                Grantee::Workspace(id) => reader.workspace.as_deref() == Some(id.as_str()),
            })
            .map(|(label, _)| label.clone())
            .collect();
        labels.sort();
        labels
    }

    pub(crate) fn open_ask(&self, view: AskView) -> oneshot::Receiver<Answer> {
        let (reply, receiver) = oneshot::channel();
        self.lock().asks.insert(view.id.clone(), PendingAsk { view, reply });
        receiver
    }

    pub(crate) fn close_ask(&self, id: &str) -> Option<AskView> {
        self.lock().asks.remove(id).map(|pending| pending.view)
    }

    /// The human answered. False when nobody waits for that question any more.
    pub fn answer(&self, id: &str, answer: Answer) -> bool {
        match self.lock().asks.remove(id) {
            Some(pending) => pending.reply.send(answer).is_ok(),
            None => false,
        }
    }

    /// Questions still open for `label`, for a browser bar that mounts after they were asked.
    pub fn open_asks(&self, label: &str) -> Vec<AskView> {
        let mut views: Vec<AskView> = self.lock().asks.values().filter(|p| p.view.label == label).map(|p| p.view.clone()).collect();
        views.sort_by(|a, b| a.id.cmp(&b.id));
        views
    }

    pub(crate) fn page_start_signal(&self, label: &str) -> Arc<Notify> {
        self.lock().page_starts.entry(label.to_string()).or_default().clone()
    }

    pub fn page_started(&self, label: &str) {
        if let Some(signal) = self.lock().page_starts.get(label) {
            signal.notify_waiters();
        }
    }

    /// `own`: it was the agent's own page, so the agent must hear that it is gone.
    pub fn closed(&self, label: &str, own: bool) {
        let mut inner = self.lock();
        inner.page_starts.remove(label);
        if own {
            inner.lost.insert(label.to_string());
        }
        // Its binding goes too, unless its bar is still there: that bar binds only when it mounts,
        // so a page closed to make room and loaded again was lost to its agent.
        if inner.bound.get(label).is_some_and(|bound| !bound.mounted) {
            inner.bound.remove(label);
        }
        // Every open question for it ends: the waiting agent hears "nobody answered".
        inner.asks.retain(|_, p| p.view.label != label);
    }
}

pub(crate) fn agents<R: Runtime, M: Manager<R>>(manager: &M) -> tauri::State<'_, BrowserAgents> {
    manager.state::<BrowserAgents>()
}

// ─── The human's side (Tauri commands) ───────────────────────────────────────

pub fn bind<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>, bound: Option<(Grantee, String)>, aside: bool) {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    match bound {
        None => agents(app).unmount(&label, app.get_webview(&label).is_some()),
        Some((grantee, name)) if aside => agents(app).bind_aside(&label, grantee, name),
        bound => agents(app).bind(&label, bound),
    }
}

/// What the eye in the bar shows for the page this browser has now.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStateView {
    pub mode: Mode,
    pub trusted: bool,
    pub allowed_here: bool,
    pub paused: bool,
    pub site: Option<String>,
    pub asks: Vec<AskView>,
}

pub fn state<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>) -> AgentStateView {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    let page = app.get_webview(&label).and_then(|w| crate::browser_page_guard::page_url(&w));
    let policy = policy::load();
    let allowed_here = match (&page, targets(app).read_grant(&label)) {
        (Some(page), Some(grant)) => origin_of(page).as_deref() == Some(grant.origin.as_str()),
        _ => false,
    };
    AgentStateView {
        mode: policy.mode,
        trusted: page.as_ref().is_some_and(|p| policy::is_trusted(&policy, p)),
        allowed_here,
        paused: agents(app).bound(&label).is_some_and(|b| b.paused),
        site: page.as_ref().and_then(policy::site_of),
        asks: agents(app).open_asks(&label),
    }
}

pub fn pause<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>, paused: bool) -> Result<(), AppError> {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    if !agents(app).set_paused(&label, paused) {
        return Err(AppError::Other("No agent uses this browser.".into()));
    }
    Ok(())
}

pub fn answer<R: Runtime>(app: &AppHandle<R>, id: &str, answer: Answer) -> bool {
    agents(app).answer(id, answer)
}

/// A Preview started loading a page (Started), and an agent's action may be waiting on it.
pub(crate) fn page_started<R: Runtime>(webview: &Webview<R>) {
    if let Some(agents) = webview.try_state::<BrowserAgents>() {
        agents.page_started(webview.label());
    }
}

/// A Preview closed.
pub(crate) fn closed<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(agents) = app.try_state::<BrowserAgents>() {
        agents.closed(label, crate::browser_pages::is_agents(app, label));
    }
}

// ─── The agent's side ────────────────────────────────────────────────────────

/// Which browser a request goes to: the one named, or the only one there is.
pub fn choose_target(shared: &[String], asked: Option<&str>) -> Result<String, Refused> {
    let asked = asked.map(str::trim).filter(|t| !t.is_empty());
    match (asked, shared) {
        (_, []) => Err((StatusCode::FORBIDDEN, NOT_SHARED.into())),
        (Some(asked), _) => shared
            .iter()
            .find(|label| *label == asked)
            .cloned()
            .ok_or_else(|| (StatusCode::FORBIDDEN, NOT_SHARED.into())),
        (None, [label]) => Ok(label.clone()),
        (None, many) => Err((
            StatusCode::CONFLICT,
            format!("More than one Lotus browser is open next to you. Name one as `target`: {}.", many.join(", ")),
        )),
    }
}

/// A browser the agent may use for this request, with the page it shows.
pub struct Admitted<R: Runtime> {
    pub label: String,
    pub webview: Webview<R>,
    pub page: Url,
    pub agent: String,
}

/// The browsers an agent sees, for `lotus_browser_targets`.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedTarget {
    pub id: String,
    pub surface: &'static str,
    pub url: Option<String>,
    /// "yes" (trusted or allowed), "asks" (a question first), "paused", "off", "read-only".
    pub access: &'static str,
    /// In a chat: "you" (your own tab) or "human".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<&'static str>,
    /// The human looks at it now.
    pub on_screen: bool,
}

pub fn shared_targets<R: Runtime>(app: &AppHandle<R>, reader: &Reader) -> Vec<SharedTarget> {
    let policy = policy::load();
    agents(app)
        .shared_with(reader)
        .into_iter()
        .filter_map(|label| {
            let webview = app.get_webview(&label)?;
            let bound = agents(app).bound(&label)?;
            let page = crate::browser_page_guard::page_url(&webview);
            let trusted = page.as_ref().is_some_and(|p| policy::is_trusted(&policy, p));
            let here = page.as_ref().is_some_and(|p| allowed_here(app, &label, p));
            let access = match gate(policy.mode, Need::Read, trusted, here, bound.paused) {
                Gate::Refuse(policy::OFF) => "off",
                Gate::Refuse(_) => "paused",
                Gate::AskSite => "asks",
                Gate::Allow if policy.mode == Mode::Read => "read-only",
                Gate::Allow => "yes",
            };
            Some(SharedTarget {
                surface: match bound.grantee {
                    Grantee::Chat(_) => "chat",
                    Grantee::Workspace(_) => "code",
                },
                url: page.map(|u| u.to_string()),
                access,
                owner: matches!(bound.grantee, Grantee::Chat(_)).then(|| if crate::browser_pages::is_agents(app, &label) { "you" } else { "human" }),
                on_screen: bound.on_screen(),
                id: label,
            })
        })
        .collect()
}

pub(crate) fn allowed_here<R: Runtime>(app: &AppHandle<R>, label: &str, page: &Url) -> bool {
    targets(app)
        .read_grant(label)
        .is_some_and(|grant| origin_of(page).as_deref() == Some(grant.origin.as_str()))
}

/// The name the cursor shows: the pane's agent name, else what the Preview was bound with.
pub fn agent_name(pane_name: Option<String>, bound: &Bound) -> String {
    pane_name
        .map(|n| n.trim().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| bound.name.clone())
}

/// Finds the browser, checks Settings, and asks the human about a site that is not trusted.
pub async fn admit<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    asked: Option<&str>,
    need: Need,
) -> Result<Admitted<R>, Refused> {
    let label = tabs::pick(app, reader, asked)?;
    let webview = app.get_webview(&label).ok_or((StatusCode::NOT_FOUND, "That browser is closed.".to_string()))?;
    // A page that asks waits for the human (#374); any script now would hang until they answer.
    if let Some(dialog) = app.try_state::<crate::browser_dialog::PageDialogs>().and_then(|d| d.open_on(&label)) {
        return Err((StatusCode::CONFLICT, crate::browser_dialog::agent_note(&dialog)));
    }
    crate::browser_preview::lifecycle::wake(&webview);
    let bound = agents(app).bound(&label).ok_or((StatusCode::FORBIDDEN, NOT_SHARED.to_string()))?;
    let agent = agent_name(pane_name, &bound);
    let page = current_page(&webview)?;
    let policy = policy::load();
    let trusted = policy::is_trusted(&policy, &page);
    match gate(policy.mode, need, trusted, allowed_here(app, &label, &page), bound.paused) {
        Gate::Allow => {}
        Gate::Refuse(why) => return Err((StatusCode::FORBIDDEN, why.into())),
        Gate::AskSite => {
            let site = policy::site_of(&page).unwrap_or_else(|| page.to_string());
            let what = match policy.mode {
                Mode::Act => format!("read and act on {site}"),
                _ => format!("read {site}"),
            };
            let view = AskView {
                id: uuid::Uuid::new_v4().to_string(),
                label: label.clone(),
                kind: AskKind::Site,
                sensitive: None,
                what,
                why: "Not a trusted site. You may be signed in here.".into(),
                site: Some(site.clone()),
                agent: agent.clone(),
            };
            match ask(app, Some(&webview), view).await {
                Some(Answer::Here | Answer::Once) => {
                    targets(app).grant_read(&label, bound.grantee.clone(), &page);
                }
                Some(Answer::Deny) => {
                    return Err(tabs::said_no(app, &label, format!("The human said no to {site}. Do not retry; ask in chat.")))
                }
                None => return Err(no_answer(app, &label)),
            }
            same_page(&webview, &page)?;
        }
    }
    Ok(Admitted { label, webview, page, agent })
}

pub(crate) fn current_page<R: Runtime>(webview: &Webview<R>) -> Result<Url, Refused> {
    crate::browser_page_guard::page_url(webview).ok_or_else(|| (StatusCode::SERVICE_UNAVAILABLE, "This browser has no page yet.".to_string()))
}

/// After a wait for the human: the page must still be on the same site.
fn same_page<R: Runtime>(webview: &Webview<R>, before: &Url) -> Result<(), Refused> {
    let now = current_page(webview)?;
    if origin_of(&now) != origin_of(before) {
        return Err((StatusCode::CONFLICT, "The page moved to another site while you waited. Nothing was done.".into()));
    }
    Ok(())
}

pub(crate) fn no_answer<R: Runtime>(app: &AppHandle<R>, label: &str) -> Refused {
    if has_bar(app, label) {
        return (StatusCode::REQUEST_TIMEOUT, "Nobody answered in 2 minutes. Nothing was done. Ask in chat.".into());
    }
    (
        StatusCode::CONFLICT,
        "This step needs the human's yes, but this chat's Preview is closed, so they cannot see the question. \
Nothing was done. Ask them in chat to open the Preview, or to trust the site in Settings › Browser, then try again."
            .into(),
    )
}

/// Whether a bar can show a question about this browser.
pub(crate) fn has_bar<R: Runtime>(app: &AppHandle<R>, label: &str) -> bool {
    agents(app).bound(label).is_some_and(|bound| bound.mounted)
}

/// Puts one question in the browser bar and waits. `None`: nobody answered, the browser closed, or
/// it has no bar to ask in ([`no_answer`] says which).
/// With no page yet (`webview` absent) every window hears it; each bar keeps only its own label.
pub(crate) async fn ask<R: Runtime>(app: &AppHandle<R>, webview: Option<&Webview<R>>, view: AskView) -> Option<Answer> {
    if !has_bar(app, &view.label) {
        return None;
    }
    let id = view.id.clone();
    let label = view.label.clone();
    let receiver = agents(app).open_ask(view.clone());
    let window = webview.map(|w| w.window().label().to_string());
    let say = |event: &str, payload: Value| match &window {
        Some(window) => app.emit_to(window, event, payload),
        None => app.emit(event, payload),
    };
    let _ = say(ASK_EVENT, serde_json::to_value(&view).unwrap_or(Value::Null));
    let answer = tokio::time::timeout(ASK_TIMEOUT, receiver).await.ok().and_then(Result::ok);
    agents(app).close_ask(&id);
    let _ = say(ASK_DONE_EVENT, json!({ "id": id, "label": label }));
    answer
}

// ─── Acting ──────────────────────────────────────────────────────────────────

const AGENT_JS: &str = include_str!("../../scripts/browser/preview-agent.js");
const INSPECT_JS: &str = crate::canvas_browser_snapshot::INSPECT_BUILDER_JS;
pub const ACTIONS: &[&str] = &["click", "type", "fill_form", "select_option", "press_key", "scroll", "hover"];
/// How long the cursor glides before the action runs, so the eye can follow it.
pub(crate) const GLIDE: Duration = Duration::from_millis(380);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActRequest {
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub action: Value,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    /// No snapshot in the reply, so the refs of the last one stay good: a step inside [`run`].
    #[serde(skip)]
    pub bare: bool,
}

/// The in-page call, with its reply sent from a hidden frame so it never cancels a navigation
/// the action itself started (a click on a link).
pub(crate) fn page_script(id: &str, call: &str) -> String {
    let request = serde_json::to_string(id).unwrap_or_else(|_| "\"\"".into());
    format!(
        "{INSPECT_JS}\n{AGENT_JS}\n;(() => {{ const send = globalThis.__lotusAgent.send; \
         Promise.resolve().then(() => {call}).then(send, (err) => send({{ action: \"action-result\", requestId: {request}, ok: false, \
         error: String((err && err.message) || err) }})); }})();"
    )
}

/// Agent name colour: one of a few calm hues, the same for the same name.
pub fn agent_color(name: &str) -> &'static str {
    const COLORS: [&str; 6] = ["#6d4fd8", "#0f8a6a", "#c2410c", "#2563eb", "#be185d", "#7c6f12"];
    let hash = name.bytes().fold(5381u32, |h, b| h.wrapping_mul(33) ^ u32::from(b));
    COLORS[(hash % COLORS.len() as u32) as usize]
}

pub async fn act<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    req: ActRequest,
) -> Result<Value, Refused> {
    let kind = req.action.get("type").and_then(Value::as_str).unwrap_or_default().to_string();
    if !ACTIONS.contains(&kind.as_str()) {
        return Err((StatusCode::BAD_REQUEST, format!("action.type must be one of: {}", ACTIONS.join(", "))));
    }
    let admitted = admit(app, reader, pane_name, req.target.as_deref(), Need::Act).await?;
    let (webview, agent) = (admitted.webview.clone(), admitted.agent.clone());
    let _status = crate::browser_agent_nav::Status::start(app, &admitted.label, &agent, steps::doing(&kind));
    let step = steps::Recording::begin(app, &webview, &agent, &kind, &req.action).await;
    let done = carry_out(app, admitted, req).await;
    step.end(app, &webview, &done).await;
    done
}

async fn carry_out<R: Runtime>(app: &AppHandle<R>, admitted: Admitted<R>, req: ActRequest) -> Result<Value, Refused> {
    let Admitted { label, webview, page, agent } = admitted;
    let rpc = app
        .try_state::<PageRpc>()
        .map(|rpc| rpc.inner().clone())
        .ok_or_else(|| (StatusCode::SERVICE_UNAVAILABLE, "Page replies are not set up.".to_string()))?;
    let budget = crate::api_server::handlers::browser::resolve_capture_timeout(req.timeout_ms);
    let who = json!({ "name": agent, "color": agent_color(&agent) });
    let _working = Working::start(app, &label);

    // 1. The cursor glides to the element, and the page says whether it is a sensitive one.
    let action_json = req.action.to_string();
    let prepared = page_call(&webview, &rpc, budget, |id| {
        let request = serde_json::to_string(id).unwrap_or_default();
        page_script(id, &format!("globalThis.__lotusAgent.prepare({request}, {action_json}, {who})"))
    })
    .await?;
    if let Some(error) = prepared.get("error").and_then(Value::as_str) {
        return Ok(json!({ "ok": false, "error": error, "target": label, "url": page.to_string() }));
    }

    // 2. Passwords, payments and files: ask every time, on every site.
    // The page refuses to do a sensitive step other than this one.
    let mut cleared = Value::Null;
    if let Some(sensitive) = prepared.get("sensitive").and_then(Value::as_str).and_then(Sensitive::parse) {
        let what = prepared.get("what").and_then(Value::as_str).unwrap_or("use a sensitive field").to_string();
        let view = AskView {
            id: uuid::Uuid::new_v4().to_string(),
            label: label.clone(),
            kind: AskKind::Sensitive,
            sensitive: Some(sensitive),
            what: what.clone(),
            why: sensitive.why().into(),
            site: policy::site_of(&page),
            agent: agent.clone(),
        };
        match ask(app, Some(&webview), view).await {
            Some(Answer::Once | Answer::Here) => {
                same_page(&webview, &page)?;
                cleared = json!({ "sensitive": prepared["sensitive"], "what": what });
            }
            Some(Answer::Deny) => {
                let _ = webview.eval("globalThis.__lotusAgent && globalThis.__lotusAgent.rest()");
                return Err(tabs::said_no(app, &label, format!("The human denied: {what}. Do not retry; ask in chat.")));
            }
            None => return Err(no_answer(app, &label)),
        }
    } else {
        tokio::time::sleep(GLIDE).await;
    }

    // 3. The action. A click that moves the page ends the wait as soon as the next page starts.
    let started = agents(app).page_start_signal(&label);
    let moved = started.notified();
    tokio::pin!(moved);
    moved.as_mut().enable();
    // A step that makes the page ask ends there: only the human answers (#374).
    let dialogs = app.try_state::<crate::browser_dialog::PageDialogs>();
    let _acting = dialogs.as_ref().map(|d| d.acting(&label, &agent));
    let asking = dialogs.as_ref().map(|d| d.signal(&label)).unwrap_or_default();
    let asked = asking.notified();
    tokio::pin!(asked);
    asked.as_mut().enable();
    let call = rpc.call(&label);
    let id = call.id().to_string();
    let request = serde_json::to_string(&id).unwrap_or_default();
    // The human may have taken two minutes to answer: keep their keyboard, and the page awake, again.
    crate::browser_preview::lifecycle::wake(&webview);
    let how = json!({ "cleared": cleared, "bare": req.bare });
    webview
        .eval(page_script(&id, &format!("globalThis.__lotusAgent.perform({request}, {action_json}, {who}, {}, {how})", budget.as_millis())))
        .map_err(|err| (StatusCode::SERVICE_UNAVAILABLE, err.to_string()))?;
    let base = json!({ "target": label, "url": page.to_string() });
    tokio::select! {
        reply = call.reply(budget) => {
            let result = reply
                .and_then(|payload| crate::canvas_browser_snapshot::action_from_payload(&payload, &id))
                .ok_or_else(|| (StatusCode::GATEWAY_TIMEOUT, format!("The page did not answer within {}ms.", budget.as_millis())))?;
            let mut out = result;
            out["target"] = base["target"].clone();
            out["url"] = base["url"].clone();
            Ok(out)
        }
        _ = &mut asked => {
            let note = dialogs
                .as_ref()
                .and_then(|d| d.open_on(&label))
                .map(|dialog| crate::browser_dialog::agent_note(&dialog))
                .unwrap_or_else(|| "The page asked the human a question.".into());
            Ok(json!({ "ok": true, "target": label, "url": page.to_string(), "asking": true, "note": note }))
        }
        _ = &mut moved => Ok(json!({
            "ok": true,
            "target": label,
            "url": page.to_string(),
            "navigated": true,
            "note": "The page started loading another address. Take a new snapshot before the next step.",
        })),
    }
}

/// Runs one in-page call and returns its parsed `action-result` payload.
pub(crate) async fn page_call<R: Runtime>(
    webview: &Webview<R>,
    rpc: &PageRpc,
    budget: Duration,
    script: impl FnOnce(&str) -> String,
) -> Result<Value, Refused> {
    let call = rpc.call(webview.label());
    let id = call.id().to_string();
    webview.eval(script(&id)).map_err(|err| (StatusCode::SERVICE_UNAVAILABLE, err.to_string()))?;
    call.reply(budget)
        .await
        .and_then(|payload| serde_json::from_str::<Value>(&payload).ok())
        .filter(|value| value.get("requestId").and_then(Value::as_str) == Some(id.as_str()))
        .ok_or_else(|| (StatusCode::GATEWAY_TIMEOUT, format!("The page did not answer within {}ms.", budget.as_millis())))
}

/// Lights the browser's eye dot while an agent works in it, on every return path.
pub(crate) struct Working<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    label: String,
}

impl<'a, R: Runtime> Working<'a, R> {
    pub(crate) fn start(app: &'a AppHandle<R>, label: &str) -> Self {
        let _ = app.emit(crate::browser_read::READING_EVENT, json!({ "label": label, "active": true }));
        Self { app, label: label.to_string() }
    }
}

impl<R: Runtime> Drop for Working<'_, R> {
    fn drop(&mut self) {
        let _ = self.app.emit(crate::browser_read::READING_EVENT, json!({ "label": self.label, "active": false }));
    }
}

pub mod run;
pub mod steps;
pub(crate) mod tabs;

#[cfg(test)]
mod tests;
