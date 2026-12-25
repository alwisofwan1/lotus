//! The steps an agent took in a browser, each with a picture (mockups/browser-agent-steps.html, A).
//!
//! For the human only: the agent gets nothing of it back. Kept in memory, gone after a restart. A
//! click is pictured just before it happens, with the place it lands; typing just after, so the
//! picture shows the words. The page says where secrets are (`frame` in `preview-agent.js`), and
//! they are painted over; a page that does not answer that gets no picture at all.

use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime, Url, Webview};
use tokio::time::{Duration, Instant};

use super::tabs::pick;
use crate::browser_pages::chat_of;
use super::{agent_name, agents, page_call, page_script, Refused};
use crate::browser_page_rpc::PageRpc;
use crate::browser_targets::Reader;
use crate::canvas_browser_screenshot::small::{capture_small, paint_over};

/// To every window: the steps of browser `label` changed. `{label}`.
pub const STEPS_EVENT: &str = "browser-preview-agent-steps";

const FRAME_BUDGET: Duration = Duration::from_millis(600);
const SHOT_BUDGET: Duration = Duration::from_millis(1200);
/// The longest one picture can hold up a step.
pub const PICTURE_BUDGET: Duration = Duration::from_millis(1800);
/// After the last step the page is pictured once more, unless another step comes first.
const RESULT_AFTER: Duration = Duration::from_millis(2500);
/// How wide a picture is, in points (twice that in pixels on a Retina screen).
const WIDTH: f64 = 720.0;
/// Steps kept: for one browser, and for all of them. A picture is about 100 KB.
const MAX_HERE: usize = 60;
const MAX_ALL: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// One step, as the viewer shows it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub id: String,
    /// When it began, and how long it took, in ms.
    pub at: u64,
    pub ms: u64,
    pub agent: String,
    /// "Clicked", "Could not click".
    pub verb: String,
    /// "Choose Studio", "a password".
    pub object: String,
    /// Where it acted, in parts of the picture (0 to 1).
    pub target: Option<Rect>,
    /// Why it did not work.
    pub failed: Option<String>,
    /// It typed a secret: the picture and the words leave it out.
    pub secret: bool,
    pub picture: bool,
    /// Not a step but how the page looked after the last one.
    pub result: bool,
}

struct Kept {
    step: Step,
    picture: Option<Arc<Vec<u8>>>,
}

#[derive(Default)]
struct Inner {
    steps: HashMap<String, VecDeque<Kept>>,
    /// Grows with every step begun, so a late look at the result knows it is too late.
    turns: HashMap<String, u64>,
}

/// Managed as Tauri state. Kept per chat, whichever of its tabs a step was in: each label here is
/// `chat_of` that tab.
#[derive(Default)]
pub struct AgentSteps(Mutex<Inner>);

impl AgentSteps {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A step begins: the look at the last one's result was only a stop on the way.
    fn begin(&self, label: &str) -> u64 {
        let mut inner = self.lock();
        if let Some(here) = inner.steps.get_mut(label) {
            if here.back().is_some_and(|kept| kept.step.result) {
                here.pop_back();
            }
        }
        let turn = inner.turns.entry(label.to_string()).or_default();
        *turn += 1;
        *turn
    }

    fn turn(&self, label: &str) -> u64 {
        self.lock().turns.get(label).copied().unwrap_or_default()
    }

    fn add(&self, label: &str, step: Step, picture: Option<Vec<u8>>) {
        let mut inner = self.lock();
        let here = inner.steps.entry(label.to_string()).or_default();
        // Scrolling on is one step, however many calls it took.
        if step.failed.is_none() && step.verb.starts_with("Scrolled") && here.back().is_some_and(|k| k.step.verb == step.verb && k.step.failed.is_none()) {
            here.pop_back();
        }
        here.push_back(Kept { step, picture: picture.map(Arc::new) });
        while here.len() > MAX_HERE {
            here.pop_front();
        }
        while inner.steps.values().map(VecDeque::len).sum::<usize>() > MAX_ALL {
            let oldest = inner.steps.iter().filter_map(|(label, all)| Some((all.front()?.step.at, label.clone()))).min();
            let Some((_, oldest)) = oldest else { break };
            if let Some(all) = inner.steps.get_mut(&oldest) {
                all.pop_front();
            }
        }
    }

    pub fn list(&self, label: &str) -> Vec<Step> {
        self.lock().steps.get(label).map(|all| all.iter().map(|kept| kept.step.clone()).collect()).unwrap_or_default()
    }

    pub fn picture(&self, label: &str, id: &str) -> Option<Arc<Vec<u8>>> {
        self.lock().steps.get(label)?.iter().find(|kept| kept.step.id == id)?.picture.clone()
    }
}

/// For the frontend, which asks by the key [`chat_of`] makes: the steps as JSON, or one step's picture (empty when it is gone).
pub fn answer<R: Runtime>(app: &AppHandle<R>, label: &str, picture: Option<&str>) -> Vec<u8> {
    let Some(steps) = app.try_state::<AgentSteps>() else { return Vec::new() };
    match picture {
        Some(id) => steps.picture(label, id).map(|bytes| bytes.to_vec()).unwrap_or_default(),
        None => serde_json::to_vec(&steps.list(label)).unwrap_or_default(),
    }
}

// ─── The picture ─────────────────────────────────────────────────────────────

/// What the page says about itself for a picture.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Frame {
    width: f64,
    height: f64,
    title: String,
    name: String,
    sensitive: Option<String>,
    target: Option<Rect>,
    masks: Vec<Rect>,
}

/// `rect` in parts of the view, or `None` when nothing of it is in view.
fn part_of(rect: Rect, width: f64, height: f64) -> Option<Rect> {
    if width <= 0.0 || height <= 0.0 {
        return None;
    }
    let (left, top) = ((rect.x / width).clamp(0.0, 1.0), (rect.y / height).clamp(0.0, 1.0));
    let (right, bottom) = (((rect.x + rect.width) / width).clamp(0.0, 1.0), ((rect.y + rect.height) / height).clamp(0.0, 1.0));
    (right > left && bottom > top).then_some(Rect { x: left, y: top, width: right - left, height: bottom - top })
}

/// The page as it is now. `action`: also finds what it acts on; without one, what the last did.
async fn look<R: Runtime>(app: &AppHandle<R>, webview: &Webview<R>, action: Option<&Value>) -> (Frame, Option<Vec<u8>>) {
    let Some(rpc) = app.try_state::<PageRpc>().map(|rpc| rpc.inner().clone()) else { return Default::default() };
    let action = action.map_or("null".to_string(), Value::to_string);
    let framed = page_call(webview, &rpc, FRAME_BUDGET, |id| {
        let request = serde_json::to_string(id).unwrap_or_default();
        page_script(id, &format!("globalThis.__lotusAgent.frame({request}, {action})"))
    })
    .await;
    let Some(frame) = framed.ok().filter(|v| v["ok"] == true).and_then(|v| serde_json::from_value::<Frame>(v).ok()) else {
        return Default::default();
    };
    let secrets: Vec<Rect> = frame.masks.iter().filter_map(|mask| part_of(*mask, frame.width, frame.height)).collect();
    let picture = capture_small(webview, frame.width.clamp(200.0, WIDTH), !secrets.is_empty(), SHOT_BUDGET).await;
    let _ = webview.eval("globalThis.__lotusAgent && globalThis.__lotusAgent.unframe()");
    let picture = match picture {
        Ok(picture) if secrets.is_empty() => Some(picture),
        Ok(picture) => {
            let boxes = secrets.iter().map(|r| (r.x, r.y, r.width, r.height)).collect::<Vec<_>>();
            tauri::async_runtime::spawn_blocking(move || paint_over(&picture, &boxes)).await.ok().and_then(Result::ok)
        }
        Err(err) => {
            eprintln!("[Preview] no picture of an agent's step: {err}");
            None
        }
    };
    (frame, picture)
}

// ─── What a step is called ───────────────────────────────────────────────────

fn said<'a>(action: &'a Value, key: &str) -> &'a str {
    action.get(key).and_then(Value::as_str).map(str::trim).unwrap_or_default()
}

fn clip(text: &str, max: usize) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= max {
        return text;
    }
    format!("{}…", text.chars().take(max - 1).collect::<String>())
}

/// `(done, failed)` of an action, and what it acted on.
fn words(kind: &str, action: &Value, frame: &Frame) -> (String, String, String) {
    let name = if frame.name.is_empty() { said(action, "label") } else { &frame.name };
    let (done, failed, object) = match kind {
        "click" => ("Clicked", "Could not click", name.to_string()),
        "hover" => ("Pointed at", "Could not point at", if name.is_empty() { said(action, "text").to_string() } else { name.to_string() }),
        "type" => match frame.sensitive.as_deref() {
            Some("payment") => ("Typed", "Could not type", "card details".into()),
            Some(_) => ("Typed", "Could not type", "a password".into()),
            None => ("Typed", "Could not type", said(action, "text").to_string()),
        },
        "fill_form" => {
            let fields = action["fields"].as_array().map_or(0, Vec::len);
            ("Filled in", "Could not fill in", if fields == 1 { "1 field".into() } else { format!("{fields} fields") })
        }
        "select_option" => {
            let value = ["value", "option", "text"].iter().map(|key| said(action, key)).find(|v| !v.is_empty()).unwrap_or(name);
            ("Chose", "Could not choose", if frame.sensitive.is_some() { "card details".into() } else { value.to_string() })
        }
        // A single character typed as a key may be part of a secret.
        "press_key" => ("Pressed", "Could not press", if frame.sensitive.is_some() { "a key".into() } else { said(action, "key").to_string() }),
        _ => {
            let way = if said(action, "ref").is_empty() && said(action, "label").is_empty() { said(action, "direction") } else { "" };
            let (done, object) = match way {
                "" if name.is_empty() => ("Scrolled down".to_string(), String::new()),
                "" => ("Scrolled to".to_string(), name.to_string()),
                way => (format!("Scrolled {way}"), String::new()),
            };
            return (done, "Could not scroll".into(), clip(&object, 48));
        }
    };
    (done.into(), failed.into(), clip(&object, 48))
}

/// What the chip in the bar says while it happens.
pub(super) fn doing(kind: &str) -> &'static str {
    match kind {
        "click" => "clicking",
        "type" => "typing",
        "fill_form" => "filling the form",
        "select_option" => "choosing",
        "press_key" => "pressing a key",
        "hover" => "pointing",
        _ => "scrolling",
    }
}

/// An error written for the agent, as one sentence for the human.
fn plain(error: &str) -> String {
    if error.starts_with("The human") {
        return "You said no.".into();
    }
    if error.starts_with("The page did not answer") {
        return "The page did not answer in time.".into();
    }
    let error = error.split(" — take a new").next().unwrap_or(error);
    let error = error.strip_prefix("The click would not reach the element: ").unwrap_or(error);
    let first = error.split(". ").next().unwrap_or(error).trim().trim_end_matches('.');
    let mut chars = first.chars();
    let first = chars.next().map(|c| c.to_uppercase().chain(chars).collect::<String>()).unwrap_or_default();
    format!("{}.", clip(&first, 140))
}

/// Why a result is not a success, if it is not.
fn failure(done: &Result<Value, Refused>) -> Option<String> {
    match done {
        Err((_, why)) => Some(plain(why)),
        Ok(value) if value["ok"] == true => None,
        Ok(value) => Some(plain(value["error"].as_str().unwrap_or("It did not work"))),
    }
}

/// "/pricing" on this machine, "example.com/pricing" elsewhere. Never the query: it may hold a token.
fn place(url: &str) -> String {
    let Ok(url) = Url::parse(url) else { return clip(url, 48) };
    let path = url.path();
    let place = match url.host_str() {
        Some("localhost" | "127.0.0.1" | "0.0.0.0" | "[::1]") => path.to_string(),
        Some(host) => format!("{host}{}", if path == "/" { "" } else { path }),
        None => path.rsplit('/').next().unwrap_or(path).to_string(),
    };
    clip(&place, 48)
}

// ─── Recording ───────────────────────────────────────────────────────────────

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or_default()
}

/// One action, from before it touches the page until its result is known.
pub(super) struct Recording {
    label: String,
    agent: String,
    kind: String,
    action: Value,
    turn: u64,
    at: u64,
    begun: Instant,
    frame: Frame,
    picture: Option<Vec<u8>>,
    /// Pictured after the action instead of before it.
    after: bool,
}

/// Typing, choosing and scrolling show what they did; a click shows where it lands.
fn pictured_after(kind: &str, action: &Value) -> bool {
    match kind {
        "click" | "press_key" => false,
        "type" => action["submit"] != true,
        _ => true,
    }
}

impl Recording {
    pub(super) async fn begin<R: Runtime>(app: &AppHandle<R>, webview: &Webview<R>, agent: &str, kind: &str, action: &Value) -> Self {
        let label = webview.label().to_string();
        let turn = app.try_state::<AgentSteps>().map(|steps| steps.begin(&chat_of(app, &label))).unwrap_or_default();
        let after = pictured_after(kind, action);
        let (at, begun) = (now_ms(), Instant::now());
        let (frame, picture) = if after { Default::default() } else { look(app, webview, Some(action)).await };
        Self { label, agent: agent.into(), kind: kind.into(), action: action.clone(), turn, at, begun, frame, picture, after }
    }

    pub(super) async fn end<R: Runtime>(mut self, app: &AppHandle<R>, webview: &Webview<R>, done: &Result<Value, Refused>) {
        let ms = self.begun.elapsed().as_millis() as u64;
        // A page that asks the human a question answers nothing until they do.
        if self.after && !matches!(done, Ok(value) if value["asking"] == true) {
            (self.frame, self.picture) = look(app, webview, None).await;
        }
        let failed = failure(done);
        let (went, not, object) = words(&self.kind, &self.action, &self.frame);
        let step = Step {
            id: uuid::Uuid::new_v4().to_string(),
            at: self.at,
            ms,
            agent: self.agent.clone(),
            verb: if failed.is_some() { not } else { went },
            object,
            target: self.frame.target.and_then(|rect| part_of(rect, self.frame.width, self.frame.height)),
            secret: self.frame.sensitive.as_deref().is_some_and(|sort| sort != "file"),
            picture: self.picture.is_some(),
            result: false,
            failed,
        };
        let shows_result = self.after || step.failed.is_some();
        keep(app, &self.label, step, self.picture);
        if !shows_result {
            result_later(app, &self.label, &self.agent, self.turn);
        }
    }
}

fn keep<R: Runtime>(app: &AppHandle<R>, label: &str, step: Step, picture: Option<Vec<u8>>) {
    let Some(steps) = app.try_state::<AgentSteps>() else { return };
    let label = chat_of(app, label);
    steps.add(&label, step, picture);
    let _ = app.emit(STEPS_EVENT, json!({ "label": label }));
}

/// The page a while after a click, if that click was the last step.
fn result_later<R: Runtime>(app: &AppHandle<R>, label: &str, agent: &str, turn: u64) {
    let (app, label, agent) = (app.clone(), label.to_string(), agent.to_string());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(RESULT_AFTER).await;
        let last = || app.try_state::<AgentSteps>().is_some_and(|steps| steps.turn(&chat_of(&app, &label)) == turn);
        let Some(webview) = app.get_webview(&label).filter(|_| last()) else { return };
        let (at, (frame, picture)) = (now_ms(), look(&app, &webview, None).await);
        if picture.is_none() || !last() {
            return;
        }
        let title = if frame.title.is_empty() {
            crate::browser_page_guard::page_url(&webview).map(|url| place(url.as_str())).unwrap_or_default()
        } else {
            clip(&frame.title, 48)
        };
        keep(&app, &label, seen(at, 0, &agent, "Saw", title, None, true, true), picture);
    });
}

#[allow(clippy::too_many_arguments)]
fn seen(at: u64, ms: u64, agent: &str, verb: &str, object: String, failed: Option<String>, picture: bool, result: bool) -> Step {
    Step { id: uuid::Uuid::new_v4().to_string(), at, ms, agent: agent.into(), verb: verb.into(), object, target: None, failed, secret: false, picture, result }
}

/// A step known by its result only: a page opened, a wait. `asked`: when it began.
pub struct Began {
    at: u64,
    begun: Instant,
}

impl Began {
    pub fn now() -> Self {
        Self { at: now_ms(), begun: Instant::now() }
    }

    /// `words`: what it is called when it worked, when it did not, and on what.
    pub async fn end<R: Runtime>(
        self,
        app: &AppHandle<R>,
        reader: &Reader,
        pane_name: Option<String>,
        target: Option<&str>,
        words: Option<(&str, &str, String)>,
        done: &Result<Value, Refused>,
    ) {
        let Some((went, not, object)) = words else { return };
        // Refused before it began (a typo, a paused agent): nothing happened in the browser.
        if matches!(done, Err((code, why)) if *code == StatusCode::BAD_REQUEST || (*code == StatusCode::FORBIDDEN && !why.starts_with("The human"))) {
            return;
        }
        let named = done.as_ref().ok().and_then(|value| value["target"].as_str()).map(str::to_string);
        let Some(label) = named.or_else(|| pick(app, reader, target).ok()).or_else(|| crate::browser_agent_nav::own_label(app, reader)) else { return };
        let Some(bound) = agents(app).bound(&label) else { return };
        let ms = self.begun.elapsed().as_millis() as u64;
        if let Some(steps) = app.try_state::<AgentSteps>() {
            steps.begin(&chat_of(app, &label));
        }
        let picture = match (app.get_webview(&label), done) {
            (Some(webview), Ok(_)) => look(app, &webview, None).await.1,
            _ => None,
        };
        let failed = failure(done);
        let verb = if failed.is_some() { not } else { went };
        let step = Step { target: None, ..seen(self.at, ms, &agent_name(pane_name, &bound), verb, object, failed, picture.is_some(), false) };
        keep(app, &label, step, picture);
    }
}

/// What opening `url`, or going back, forward or reloading, is called.
pub fn opening(url: Option<&str>, history: Option<crate::browser_agent_nav::History>, done: &Result<Value, Refused>) -> Option<(&'static str, &'static str, String)> {
    use crate::browser_agent_nav::History;
    Some(match history {
        Some(History::Back) => ("Went back", "Could not go back", String::new()),
        Some(History::Forward) => ("Went forward", "Could not go forward", String::new()),
        Some(History::Reload) => ("Reloaded", "Could not reload", String::new()),
        None => {
            let arrived = done.as_ref().ok().and_then(|value| value["url"].as_str()).filter(|url| !url.is_empty());
            ("Opened", "Could not open", place(arrived.or(url)?.trim()))
        }
    })
}

/// What a wait is called. A wait for the page to load is no step: the one before it shows the page.
pub fn waiting(text: Option<&str>, gone: Option<&str>) -> Option<(&'static str, &'static str, String)> {
    let clean = |text: Option<&str>| text.map(str::trim).filter(|t| !t.is_empty()).map(|t| clip(t, 48));
    if let Some(text) = clean(text) {
        return Some(("Saw", "Did not see", text));
    }
    clean(gone).map(|text| ("Saw it go:", "Still there:", text))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn step(at: u64, verb: &str, result: bool) -> Step {
        seen(at, 1, "Mio", verb, String::new(), None, true, result)
    }

    #[test]
    fn the_result_goes_when_another_step_begins() {
        let steps = AgentSteps::default();
        let turn = steps.begin("a");
        steps.add("a", step(1, "Clicked", false), Some(vec![1]));
        assert_eq!(steps.turn("a"), turn);
        steps.add("a", step(2, "Saw", true), None);
        assert_eq!(steps.list("a").len(), 2);
        assert!(steps.begin("a") > turn, "a late look at the result sees that it is late");
        assert_eq!(steps.list("a").len(), 1);
        let id = &steps.list("a")[0].id;
        assert_eq!(*steps.picture("a", id).unwrap(), vec![1]);
        assert!(steps.picture("b", id).is_none(), "another browser's picture is not given");
    }

    #[test]
    fn scrolling_on_is_one_step_and_old_steps_go() {
        let steps = AgentSteps::default();
        steps.add("a", step(1, "Scrolled down", false), None);
        steps.add("a", step(2, "Scrolled down", false), None);
        steps.add("a", step(3, "Scrolled up", false), None);
        assert_eq!(steps.list("a").iter().map(|s| s.at).collect::<Vec<_>>(), [2, 3]);
        for label in ["b", "c", "d", "e"] {
            for at in 10..90 {
                steps.add(label, step(at, "Clicked", false), None);
            }
            assert_eq!(steps.list(label).len(), MAX_HERE.min(steps.list(label).len()));
        }
        let all: usize = ["a", "b", "c", "d", "e"].iter().map(|l| steps.list(l).len()).sum();
        assert_eq!(all, MAX_ALL);
        assert!(steps.list("a").is_empty(), "the oldest go first");
    }

    #[test]
    fn a_secret_is_never_in_the_words() {
        let secret = Frame { sensitive: Some("password".into()), name: "Password".into(), ..Default::default() };
        let action = json!({ "type": "type", "ref": "e1", "text": "hunter2" });
        assert_eq!(words("type", &action, &secret), ("Typed".into(), "Could not type".into(), "a password".into()));
        assert_eq!(words("press_key", &json!({ "key": "7" }), &secret).2, "a key");
        let card = Frame { sensitive: Some("payment".into()), ..Default::default() };
        assert_eq!(words("select_option", &json!({ "value": "12/29" }), &card).2, "card details");
        assert_eq!(words("type", &action, &Frame::default()).2, "hunter2");
    }

    #[test]
    fn an_error_for_the_agent_reads_as_one_sentence_for_the_human() {
        assert_eq!(plain("The human denied: type in the “PIN” field. Do not retry; ask in chat."), "You said no.");
        assert_eq!(plain("The click would not reach the element: it is covered by <div.cookie>."), "It is covered by <div.cookie>.");
        assert_eq!(plain("no visible control is called \"Go\" — take a new snapshot"), "No visible control is called \"Go\".");
        assert_eq!(plain("The page did not answer within 4000ms."), "The page did not answer in time.");
    }

    #[test]
    fn a_place_keeps_no_query_and_a_target_stays_in_the_picture() {
        assert_eq!(place("http://localhost:5173/pricing?token=abc"), "/pricing");
        assert_eq!(place("https://example.com/"), "example.com");
        let rect = Rect { x: -10.0, y: 50.0, width: 60.0, height: 100.0 };
        assert_eq!(part_of(rect, 100.0, 100.0), Some(Rect { x: 0.0, y: 0.5, width: 0.5, height: 0.5 }));
        assert_eq!(part_of(Rect { y: 200.0, ..rect }, 100.0, 100.0), None);
    }

    #[test]
    fn a_wait_for_the_page_is_no_step() {
        assert!(waiting(None, None).is_none());
        assert_eq!(waiting(Some(" Welcome "), None).unwrap().2, "Welcome");
        let refused: Result<Value, Refused> = Err((StatusCode::BAD_GATEWAY, "Nothing answers at localhost:3000. Start it.".into()));
        assert_eq!(opening(Some("http://localhost:3000/a"), None, &refused).unwrap().2, "/a");
        assert_eq!(failure(&refused).unwrap(), "Nothing answers at localhost:3000.");
    }
}
