//! The agent moves the browser next to its Chat or Code workspace: opens an address, goes back,
//! forward or reloads, and waits for the page (mockups/browser-agent-navigate.html).
//!
//! Opening goes through the frontend, which owns the address a Preview shows: Lotus asks the
//! browser's bar to go there (`NAVIGATE_EVENT`), exactly as if the human typed it. With no browser
//! on screen yet, Lotus first asks the Chat or the Code workspace to open one (`OPEN_EVENT`).
//! When that browser is not on screen, Lotus loads the page itself (`background`).
//! Trusted sites open at once; any other site asks in the bar first, as `browser_agent` does.

mod background;

use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, Url, Webview};
use tokio::time::{Duration, Instant};

use crate::browser_agent::tabs::{pick, said_no};
use crate::browser_agent::{
    admit, agent_color, agent_name, agents, allowed_here, ask, choose_target, current_page, no_answer, page_call,
    page_script, Admitted, Answer, AskKind, AskView, Refused,
};
use crate::browser_agent_policy::{self as policy, gate, Gate, Need, PAUSED};
use crate::browser_page_rpc::PageRpc;
use crate::browser_preview::{normalize_browser_preview_url, targets};
use crate::browser_targets::{origin_of, Reader};

pub use background::{agent_label, Home};

/// To every window: open a browser for this chat or workspace. `{chat, workspace, paneId}`.
pub const OPEN_EVENT: &str = "browser-preview-agent-open";
/// To every window: the browser `label` should go to `url`, as if typed in its bar.
pub const NAVIGATE_EVENT: &str = "browser-preview-agent-navigate";
/// To every window: what the agent does in browser `label` now, for the chip in its bar.
pub const STATUS_EVENT: &str = "browser-preview-agent-status";

/// How long a Chat or Code workspace has to put a browser on screen.
pub(crate) const OPEN_WAIT: Duration = Duration::from_secs(8);
/// How long a page has to start loading after the bar was told to go.
pub(crate) const START_WAIT: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(200);
pub(crate) const CHECK_BUDGET: Duration = Duration::from_millis(1500);
/// After `complete`, how long a navigation waits more for a single-page app to draw and go still.
const SETTLE_CAP: Duration = Duration::from_secs(4);
/// The DOM has not changed for this long: the page is drawn.
const QUIET_MS: u64 = 500;
/// A page with no text at all is ready only after a longer stillness (a blank page stays blank).
const QUIET_EMPTY_MS: u64 = 1500;

/// How far a page is, from one `check` reply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Loading,
    /// `complete`, but a single-page app may still be drawing.
    Drawing,
    Ready,
}

impl Phase {
    /// Seen 2026-12-02 on YouTube: `complete` came while the page showed only grey boxes, and the
    /// snapshot was empty. Ready needs a still DOM with some text. A page script without
    /// `quietMs` (an older one) is ready at `complete`, as before.
    fn of(reply: &Value) -> Phase {
        if reply["ready"] != "complete" {
            return Phase::Loading;
        }
        let Some(quiet) = reply["quietMs"].as_u64() else { return Phase::Ready };
        let content = reply["content"].as_bool().unwrap_or(true);
        if quiet >= QUIET_EMPTY_MS || (content && quiet >= QUIET_MS) {
            Phase::Ready
        } else {
            Phase::Drawing
        }
    }
}
pub const WAIT_DEFAULT: Duration = Duration::from_secs(10);
pub const WAIT_MAX: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum History {
    Back,
    Forward,
    Reload,
}

impl History {
    fn verb(self) -> &'static str {
        match self {
            History::Back => "back",
            History::Forward => "forward",
            History::Reload => "reload",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NavRequest {
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub history: Option<History>,
    /// How long to wait for the page to load, in ms (default 20 s, max 30 s).
    #[serde(default)]
    pub wait_ms: Option<u64>,
}

/// The chip in the bar ("Nami · opening"), on while the guard lives.
pub(crate) struct Status<'a, R: Runtime> {
    app: &'a AppHandle<R>,
    label: String,
}

impl<'a, R: Runtime> Status<'a, R> {
    pub(crate) fn start(app: &'a AppHandle<R>, label: &str, agent: &str, verb: &str) -> Self {
        let _ = app.emit(
            STATUS_EVENT,
            json!({ "label": label, "agent": agent, "color": agent_color(agent), "verb": verb, "active": true }),
        );
        Self { app, label: label.to_string() }
    }
}

impl<R: Runtime> Drop for Status<'_, R> {
    fn drop(&mut self) {
        let _ = self.app.emit(STATUS_EVENT, json!({ "label": self.label, "active": false }));
    }
}

/// The agent's own browser list, with or without a page in it.
fn bound_surfaces<R: Runtime>(app: &AppHandle<R>, reader: &Reader) -> Vec<String> {
    agents(app).shared_with(reader)
}

/// Asks the Chat or Code workspace to show the agent's browser. A chat not on screen does nothing.
fn show<R: Runtime>(app: &AppHandle<R>, reader: &Reader, pane: Option<&str>) {
    let _ = app.emit(OPEN_EVENT, json!({ "chat": reader.chat, "workspace": reader.workspace, "paneId": pane }));
}

/// The browser the agent opens pages in. In a chat: its own tab, never one of the human's, also when
/// the chat is not on screen (`background` makes the page then). In Code: the pane there is, or one
/// the workspace opens now.
async fn surface<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane: Option<&str>,
    asked: Option<&str>,
) -> Result<String, Refused> {
    if let Some(own) = background::agent_begins(app, reader) {
        if agents(app).bound(&own).is_none() {
            show(app, reader, pane);
            let deadline = Instant::now() + background::CHAT_BAR_WAIT;
            while agents(app).bound(&own).is_none() && Instant::now() < deadline {
                tokio::time::sleep(POLL).await;
            }
        } else if !crate::browser_agent::has_bar(app, &own) {
            // Closed by the human since: a page the agent moves is worth seeing, if its chat is on screen.
            show(app, reader, pane);
        }
        return Ok(own);
    }
    let mut shared = bound_surfaces(app, reader);
    if shared.is_empty() && asked.map(str::trim).filter(|t| !t.is_empty()).is_none() {
        show(app, reader, pane);
        let deadline = Instant::now() + OPEN_WAIT;
        while shared.is_empty() && Instant::now() < deadline {
            tokio::time::sleep(POLL).await;
            shared = bound_surfaces(app, reader);
        }
        if shared.is_empty() {
            return Err((
                StatusCode::CONFLICT,
                "Lotus could not open a browser next to you. Ask the human to open a Browser pane in your workspace."
                    .into(),
            ));
        }
    }
    let label = choose_target(&shared, asked)?;
    if !crate::browser_agent::has_bar(app, &label) {
        show(app, reader, pane);
    }
    Ok(label)
}

/// Opens `url` in the browser next to the agent, asking first for a site that is not trusted.
pub async fn navigate<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane: Option<&str>,
    pane_name: Option<String>,
    home: Home,
    req: NavRequest,
) -> Result<Value, Refused> {
    if let Some(history) = req.history {
        return go_history(app, reader, pane_name, req.target.as_deref(), history, req.wait_ms).await;
    }
    let raw = req.url.as_deref().map(str::trim).unwrap_or_default();
    if raw.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "url is required".into()));
    }
    // An address is checked before any browser opens; a relative path needs the open page first.
    let absolute = if is_relative(raw) {
        None
    } else if crate::canvas_browser_local_files::is_file_url(raw) {
        Some(background::local_file(raw, home.folder.as_deref())?)
    } else {
        Some(normalize_browser_preview_url(raw).map_err(|err| (StatusCode::BAD_REQUEST, err.to_string()))?)
    };
    let policy = policy::load();
    // The mode first, before any browser is opened for nothing.
    if let Gate::Refuse(why) = gate(policy.mode, Need::Act, true, true, false) {
        return Err((StatusCode::FORBIDDEN, why.into()));
    }

    let label = surface(app, reader, pane, req.target.as_deref()).await?;
    let dest = match absolute {
        Some(url) => url,
        None => {
            // "/login" of the page it works on, which may still be the human's.
            let from = pick(app, reader, req.target.as_deref()).unwrap_or_else(|_| label.clone());
            let current = app.get_webview(&from).and_then(|w| crate::browser_page_guard::page_url(&w));
            resolve_relative(raw, current.as_ref()).map_err(|why| (StatusCode::BAD_REQUEST, why))?
        }
    };
    // No binding: a page nobody has opened yet, so nobody paused it either.
    let bound = agents(app).bound(&label);
    if bound.as_ref().is_some_and(|b| b.paused) {
        return Err((StatusCode::FORBIDDEN, PAUSED.into()));
    }
    let agent = match &bound {
        Some(bound) => agent_name(pane_name, bound),
        None => pane_name.or_else(|| home.name.clone()).unwrap_or_else(|| "Agent".into()),
    };
    let site = policy::site_of(&dest).unwrap_or_else(|| dest.to_string());
    // A file is inside the agent's own folder (`local_file`), which it can read anyway.
    let approved = dest.scheme() == "file" || policy::is_trusted(&policy, &dest) || allowed_here(app, &label, &dest);
    let mut grant = false;
    if !approved {
        let view = AskView {
            id: uuid::Uuid::new_v4().to_string(),
            label: label.clone(),
            kind: AskKind::Open,
            sensitive: None,
            what: format!("open {site}"),
            why: format!("{} · not in your trusted sites", short(&dest)),
            site: Some(site.clone()),
            agent: agent.clone(),
        };
        let webview = app.get_webview(&label);
        match ask(app, webview.as_ref(), view).await {
            Some(Answer::Here | Answer::Once) => grant = true,
            Some(Answer::Deny) => {
                return Err(said_no(app, &label, format!("The human said no to {site}. Do not retry; ask in chat.")))
            }
            None => return Err(no_answer(app, &label)),
        }
    }

    let _status = Status::start(app, &label, &agent, "opening");
    let before = app.get_webview(&label).and_then(|w| crate::browser_page_guard::page_url(&w));
    let started = agents(app).page_start_signal(&label);
    let moved = started.notified();
    tokio::pin!(moved);
    moved.as_mut().enable();

    let deadline = Instant::now() + wait_budget(req.wait_ms, Duration::from_secs(20));
    if dest.scheme() != "file" {
        background::reachable(&dest, deadline).await?;
    }
    // The new page may focus a field as it loads; the human may be typing in the chat.
    crate::browser_preview::lifecycle::keyboard::hold(app, &label);
    background::load(app, reader, &label, &dest, &home, deadline).await?;
    let start_deadline = deadline.min(Instant::now() + START_WAIT);
    let mut began = false;
    while Instant::now() < start_deadline {
        let now = app.get_webview(&label).and_then(|w| crate::browser_page_guard::page_url(&w));
        if now.is_some() && now != before {
            began = true;
            break;
        }
        tokio::select! {
            _ = &mut moved => { began = true; break; }
            _ = tokio::time::sleep(POLL) => {}
        }
    }
    let Some(webview) = app.get_webview(&label).filter(|_| began) else {
        return Err((
            StatusCode::GATEWAY_TIMEOUT,
            format!("{} did not send a page in time. Its server accepts the connection but may be busy. Try again, or check the server.", short(&dest)),
        ));
    };
    let phase = wait_loaded(app, &label, deadline).await;
    if grant {
        if let Some(bound) = agents(app).bound(&label) {
            targets(app).grant_read(&label, bound.grantee, &dest);
        }
    }
    let mut out = arrived(&webview, &label, phase);
    if targets(app).is_parked(&label) {
        // Nobody chose to hear it: a page may start its sound on its own.
        crate::browser_preview::lifecycle::pause_all_media(&webview);
        out["background"] = json!(true);
    }
    Ok(out)
}

/// Back, forward or reload, on a page the agent may act on.
async fn go_history<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    asked: Option<&str>,
    history: History,
    wait_ms: Option<u64>,
) -> Result<Value, Refused> {
    let Admitted { label, webview, agent, .. } = admit(app, reader, pane_name, asked, Need::Act).await?;
    let _status = Status::start(app, &label, &agent, history.verb());
    let started = agents(app).page_start_signal(&label);
    let moved = started.notified();
    tokio::pin!(moved);
    moved.as_mut().enable();
    let before = current_page(&webview)?;
    let done = match history {
        History::Back => webview.eval("history.back();"),
        History::Forward => webview.eval("history.forward();"),
        // A first load that failed left no page: WebKit's reload is then a no-op, so load it again.
        History::Reload => match targets(app).reload_address(&label) {
            Some(url) => webview.navigate(url),
            None => webview.reload(),
        },
    };
    done.map_err(|err| (StatusCode::SERVICE_UNAVAILABLE, err.to_string()))?;
    let budget = wait_budget(wait_ms, Duration::from_secs(20));
    let deadline = Instant::now() + budget;
    // No history entry: nothing starts. A same-document step (a single-page app) changes the address only.
    let start_deadline = Instant::now() + Duration::from_millis(1500).min(budget);
    let mut began = false;
    while Instant::now() < start_deadline {
        if crate::browser_page_guard::page_url(&webview).as_ref() != Some(&before) {
            began = true;
            break;
        }
        tokio::select! {
            _ = &mut moved => { began = true; break; }
            _ = tokio::time::sleep(POLL) => {}
        }
    }
    if !began {
        return Ok(json!({
            "ok": false,
            "target": label,
            "url": before.to_string(),
            "error": format!("Nothing happened: there is no page to go {}.", history.verb()),
        }));
    }
    let phase = wait_loaded(app, &label, deadline).await;
    Ok(arrived(&webview, &label, phase))
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WaitRequest {
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub text_gone: Option<String>,
    #[serde(default)]
    pub wait_ms: Option<u64>,
}

/// What `lotus_browser_wait_for` waits for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WaitFor {
    Text(String),
    TextGone(String),
    Loaded,
}

impl WaitFor {
    pub fn from_request(text: Option<&str>, text_gone: Option<&str>) -> Result<Self, String> {
        let clean = |v: Option<&str>| v.map(str::trim).filter(|t| !t.is_empty()).map(str::to_string);
        match (clean(text), clean(text_gone)) {
            (Some(_), Some(_)) => Err("Give text or textGone, not both.".into()),
            (Some(text), None) => Ok(WaitFor::Text(text)),
            (None, Some(gone)) => Ok(WaitFor::TextGone(gone)),
            (None, None) => Ok(WaitFor::Loaded),
        }
    }

    fn verb(&self) -> String {
        match self {
            WaitFor::Text(text) => format!("waiting for “{}”", clip(text, 32)),
            WaitFor::TextGone(text) => format!("waiting for “{}” to go", clip(text, 26)),
            WaitFor::Loaded => "waiting for the page".into(),
        }
    }

    fn condition(&self) -> Value {
        match self {
            WaitFor::Text(text) => json!({ "text": text, "mark": true }),
            WaitFor::TextGone(text) => json!({ "textGone": text }),
            WaitFor::Loaded => json!({ "settle": true }),
        }
    }

    fn met(&self, reply: &Value) -> bool {
        match self {
            WaitFor::Text(_) => reply["found"] == true,
            WaitFor::TextGone(_) => reply["gone"] == true,
            WaitFor::Loaded => Phase::of(reply) == Phase::Ready,
        }
    }
}

/// Waits until a text shows, a text goes, or the page has loaded. Reads nothing back but yes/no.
pub async fn wait_for<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    req: WaitRequest,
) -> Result<Value, Refused> {
    let what = WaitFor::from_request(req.text.as_deref(), req.text_gone.as_deref())
        .map_err(|why| (StatusCode::BAD_REQUEST, why))?;
    let Admitted { label, page, agent, .. } = admit(app, reader, pane_name, req.target.as_deref(), Need::Read).await?;
    let _status = Status::start(app, &label, &agent, &what.verb());
    let budget = wait_budget(req.wait_ms, WAIT_DEFAULT);
    let begun = Instant::now();
    let deadline = begun + budget;
    let condition = what.condition();
    loop {
        let webview = app.get_webview(&label).ok_or((StatusCode::NOT_FOUND, "That browser is closed.".to_string()))?;
        let now = current_page(&webview)?;
        // The page went to another site the agent may not read: stop, and say nothing about it.
        if origin_of(&now) != origin_of(&page) && !may_read(app, &label, &now) {
            return Err((StatusCode::CONFLICT, "The page moved to another site while you waited. Read it again first.".into()));
        }
        if let Some(reply) = check(app, &webview, &condition).await {
            if what.met(&reply) {
                return Ok(json!({
                    "ok": true,
                    "target": label,
                    "url": now.to_string(),
                    "waitedMs": begun.elapsed().as_millis() as u64,
                }));
            }
        }
        if Instant::now() + POLL >= deadline {
            return Ok(json!({
                "ok": false,
                "target": label,
                "url": now.to_string(),
                "waitedMs": begun.elapsed().as_millis() as u64,
                "error": format!("Not seen within {} s. Take a snapshot to see what the page shows.", budget.as_secs()),
            }));
        }
        tokio::time::sleep(POLL).await;
    }
}

fn may_read<R: Runtime>(app: &AppHandle<R>, label: &str, page: &Url) -> bool {
    policy::is_trusted(&policy::load(), page) || allowed_here(app, label, page)
}

/// One look at the page: its `readyState`, and whether a text is there. `None`: no answer (a page
/// between two documents answers nothing).
async fn check<R: Runtime>(app: &AppHandle<R>, webview: &Webview<R>, condition: &Value) -> Option<Value> {
    // The human may close the Preview while the agent waits; the page must not fall asleep then.
    crate::browser_preview::lifecycle::wake(webview);
    let rpc = app.try_state::<PageRpc>()?.inner().clone();
    let condition = condition.to_string();
    page_call(webview, &rpc, CHECK_BUDGET, |id| {
        let request = serde_json::to_string(id).unwrap_or_default();
        page_script(id, &format!("globalThis.__lotusAgent.check({request}, {condition})"))
    })
    .await
    .ok()
}

/// Waits until the page in `label` is drawn and still, or the deadline. After `complete` it waits
/// at most `SETTLE_CAP` more, so a page that never goes still costs a few seconds, not the budget.
async fn wait_loaded<R: Runtime>(app: &AppHandle<R>, label: &str, deadline: Instant) -> Phase {
    let condition = json!({ "settle": true });
    let mut phase = Phase::Loading;
    let mut settle_deadline = deadline;
    while Instant::now() < settle_deadline {
        if let Some(webview) = app.get_webview(label) {
            if let Some(reply) = check(app, &webview, &condition).await {
                let now = Phase::of(&reply);
                if now == Phase::Ready {
                    return now;
                }
                if now == Phase::Drawing && phase == Phase::Loading {
                    settle_deadline = deadline.min(Instant::now() + SETTLE_CAP);
                }
                phase = now;
            }
        }
        tokio::time::sleep(POLL).await;
    }
    phase
}

fn arrived<R: Runtime>(webview: &Webview<R>, label: &str, phase: Phase) -> Value {
    let url = crate::browser_page_guard::page_url(webview).map(|u| u.to_string()).unwrap_or_default();
    let mut out = json!({ "ok": true, "target": label, "url": url, "loaded": phase != Phase::Loading });
    out["note"] = json!(arrival_note(phase));
    out
}

fn arrival_note(phase: Phase) -> &'static str {
    match phase {
        Phase::Ready => "The page has loaded. Take a snapshot before you act on it.",
        Phase::Drawing => "The page has loaded but is still drawing. If the snapshot looks empty, use lotus_browser_wait_for with a text you expect, then take a snapshot again.",
        Phase::Loading => "The page is still loading. Use lotus_browser_wait_for, then a snapshot.",
    }
}

pub fn wait_budget(asked_ms: Option<u64>, default: Duration) -> Duration {
    asked_ms.map(Duration::from_millis).unwrap_or(default).clamp(Duration::from_millis(500), WAIT_MAX)
}

/// `youtube.com/watch?v=…`: the address without its scheme, cut short.
/// A path, query or fragment without a host ("/login", "page2.html" is not one: it reads as a host).
/// Seen 2026-12-02: `/page2.html` became `https:///page2.html`, never loaded, and timed out as a 504.
fn is_relative(raw: &str) -> bool {
    ["/", "./", "../", "?", "#"].iter().any(|lead| raw.starts_with(lead))
}

/// Resolves a relative path against the page the browser shows, as the address bar would.
fn resolve_relative(raw: &str, current: Option<&Url>) -> Result<Url, String> {
    let base = current
        .filter(|url| matches!(url.scheme(), "http" | "https"))
        .ok_or_else(|| format!("\"{raw}\" is a relative path, and no web page is open. Give a full URL, e.g. http://localhost:3000{raw}."))?;
    let url = base.join(raw).map_err(|err| format!("Could not read \"{raw}\" as a path: {err}"))?;
    normalize_browser_preview_url(url.as_str()).map_err(|err| err.to_string())
}

fn short(url: &Url) -> String {
    let full = url.as_str();
    let bare = full.split_once("://").map_or(full, |(_, rest)| rest).trim_end_matches('/');
    clip(bare, 48)
}

fn clip(text: &str, max: usize) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= max {
        return text;
    }
    let cut: String = text.chars().take(max.saturating_sub(1)).collect();
    format!("{cut}…")
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_relative_path_resolves_against_the_open_page() {
        use super::{is_relative, resolve_relative};
        let page = tauri::Url::parse("http://localhost:3000/docs/intro?x=1").unwrap();
        for (raw, want) in [
            ("/page2.html", "http://localhost:3000/page2.html"),
            ("./next", "http://localhost:3000/docs/next"),
            ("../up", "http://localhost:3000/up"),
            ("?q=2", "http://localhost:3000/docs/intro?q=2"),
            ("#faq", "http://localhost:3000/docs/intro?x=1#faq"),
        ] {
            assert!(is_relative(raw), "{raw}");
            assert_eq!(resolve_relative(raw, Some(&page)).unwrap().as_str(), want);
        }
        for raw in ["localhost:3000", "youtube.com", "https://a.example/b", "page2.html"] {
            assert!(!is_relative(raw), "{raw}");
        }
        let blank = tauri::Url::parse("about:blank").unwrap();
        assert!(resolve_relative("/x", Some(&blank)).unwrap_err().contains("Give a full URL"));
        assert!(resolve_relative("/x", None).is_err());
    }

    use super::*;

    #[test]
    fn wait_for_takes_one_condition() {
        assert_eq!(WaitFor::from_request(Some(" Saved "), None).unwrap(), WaitFor::Text("Saved".into()));
        assert_eq!(WaitFor::from_request(None, Some("Loading")).unwrap(), WaitFor::TextGone("Loading".into()));
        assert_eq!(WaitFor::from_request(Some(" "), None).unwrap(), WaitFor::Loaded);
        assert!(WaitFor::from_request(Some("a"), Some("b")).is_err());
    }

    #[test]
    fn a_condition_is_met_by_the_page_reply() {
        let text = WaitFor::Text("Saved".into());
        assert!(text.met(&json!({ "found": true, "ready": "loading" })));
        assert!(!text.met(&json!({ "found": false, "ready": "complete" })));
        assert!(WaitFor::TextGone("x".into()).met(&json!({ "gone": true })));
        assert!(WaitFor::Loaded.met(&json!({ "ready": "complete" })));
        assert!(!WaitFor::Loaded.met(&json!({ "ready": "interactive" })));
        assert!(!WaitFor::Loaded.met(&json!({ "ready": "complete", "quietMs": 100, "content": true })));
        assert_eq!(text.condition()["mark"], true);
        assert_eq!(WaitFor::Loaded.condition()["settle"], true);
    }

    #[test]
    fn a_page_is_ready_only_when_drawn_and_still() {
        let at = |quiet: u64, content: bool| Phase::of(&json!({ "ready": "complete", "quietMs": quiet, "content": content }));
        assert_eq!(Phase::of(&json!({ "ready": "interactive", "quietMs": 9000 })), Phase::Loading);
        // A single-page app: loaded, but its DOM still changes.
        assert_eq!(at(120, true), Phase::Drawing);
        // A skeleton screen: still, but no text yet.
        assert_eq!(at(600, false), Phase::Drawing);
        assert_eq!(at(600, true), Phase::Ready);
        // A page that is blank on purpose is ready after a longer stillness.
        assert_eq!(at(1600, false), Phase::Ready);
        // An older page script sends no quietMs: ready at complete, as before.
        assert_eq!(Phase::of(&json!({ "ready": "complete" })), Phase::Ready);
    }

    #[test]
    fn the_wait_is_clamped() {
        assert_eq!(wait_budget(None, WAIT_DEFAULT), WAIT_DEFAULT);
        assert_eq!(wait_budget(Some(90_000), WAIT_DEFAULT), WAIT_MAX);
        assert_eq!(wait_budget(Some(10), WAIT_DEFAULT), Duration::from_millis(500));
    }

    #[test]
    fn the_ask_shows_a_short_address() {
        let url = Url::parse("https://www.youtube.com/watch?v=abcdefghijklmnopqrstuvwxyz0123456789").unwrap();
        let shown = short(&url);
        assert!(shown.starts_with("www.youtube.com/watch?v="));
        assert!(shown.ends_with('…'));
        assert_eq!(short(&Url::parse("http://localhost:3000/").unwrap()), "localhost:3000");
        assert_eq!(clip("waiting   for\nSaved", 40), "waiting for Saved");
    }

    #[test]
    fn history_verbs() {
        assert_eq!(History::Back.verb(), "back");
        assert_eq!(serde_json::from_value::<History>(json!("reload")).unwrap(), History::Reload);
    }
}
