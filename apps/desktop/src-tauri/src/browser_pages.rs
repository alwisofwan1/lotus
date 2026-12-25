//! Every Lotus Browser page, beside a Chat, in Code or on a Canvas: whose it is, where it was, and whether its webview is open.
//!
//! The UI made these up again from the slot's name (`code-…`, `…-agent`), and forgot all of it on a
//! reload, while the webviews lived on. Now whoever makes a page says whose it is, it is kept here
//! by webview label, and the UI asks for it when it starts ([`BrowserPages::snapshot`]).
//!
//! Also the one budget of open pages (#366, #370): a hidden page still holds its memory, so past
//! [`LIVE_PAGES`] the one seen longest ago closes. Its place keeps the address and opens it again.
//! A Canvas has a budget of its own ([`Place::budget`]).

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, Runtime, Url, Webview};

use crate::browser_agent::agents;
use crate::browser_preview::{embedded_browser_preview_slot_label, lifecycle, targets};
use crate::browser_targets::Jar;

/// To every window: a page closed to save memory. `{label, url}`: where it was.
pub const CLOSED_EVENT: &str = "browser-preview-page-closed";
/// To every window: Lotus made this browser itself, so the UI does not know whose it is. `{label, page}`.
pub const MADE_EVENT: &str = "browser-preview-page-made";

const LIVE_PAGES: usize = 5;
/// A board shows more browsers at once than a chat does, and comes back with all of them.
const LIVE_CANVAS_PAGES: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Chat,
    Code,
    Canvas,
}

/// How the places differ. Everything else about a page is the same in each of them.
impl Place {
    /// Whose logins its pages have. A Canvas is where agents are free, so never the human's.
    pub fn jar(self) -> Jar {
        match self {
            Place::Chat | Place::Code => Jar::User,
            Place::Canvas => Jar::Agent,
        }
    }

    /// Agents use any site here without a question (`browser_agent::rules`), and a page's question to them answers itself.
    pub fn agents_are_free(self) -> bool {
        self.jar() == Jar::Agent
    }

    /// How many of its pages stay open; Chat and Code share theirs.
    fn budget(self) -> usize {
        match self {
            Place::Chat | Place::Code => LIVE_PAGES,
            Place::Canvas => LIVE_CANVAS_PAGES,
        }
    }
}

/// Whose a page is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageId {
    pub place: Place,
    /// The chat, the Code pane, or on a Canvas the terminal its browser is wired to (a browser with
    /// no terminal: its own node).
    pub id: String,
    /// The agent's own page, not one of the human's.
    pub agent: bool,
    /// Which agent, by its pane: a Code workspace has more than one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
}

/// One page, as the UI needs it to go on after a reload.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageView {
    pub slot: String,
    pub page: Option<PageId>,
    /// The address its place last asked for; null when it never had one.
    pub asked: Option<String>,
    /// Where it really is, as WebKit knows it.
    pub here: Option<String>,
    /// The `file://` address of `here`, when Lotus serves a file.
    pub file: Option<String>,
    pub title: Option<String>,
    /// Its webview is there; false: closed to save memory.
    pub open: bool,
    /// Grows each time the human saw a page; 0: never.
    pub shown: u64,
}

/// What [`BrowserPages::know`] learned.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum News {
    None,
    Made,
    /// The human moved it, between Chat and Code: it was another chat's or pane's.
    Moved,
}

struct Page {
    window: String,
    view: PageView,
    /// Order of making, and of last use.
    made: u64,
    used: u64,
}

#[derive(Default)]
struct Inner {
    pages: HashMap<String, Page>,
    /// On screen, or an agent works there: never closed to make room.
    held: HashSet<String>,
    turn: u64,
}

impl Inner {
    fn next(&mut self) -> u64 {
        self.turn += 1;
        self.turn
    }
}

/// Managed as Tauri state.
#[derive(Default)]
pub struct BrowserPages(Mutex<Inner>);

impl BrowserPages {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// `slot` in `window` is `page`'s. A page that may have moved goes through [`know`].
    pub fn know(&self, window: &str, slot: &str, page: Option<PageId>) -> News {
        let mut inner = self.lock();
        let label = embedded_browser_preview_slot_label(window, Some(slot));
        if let Some(known) = inner.pages.get_mut(&label) {
            if page.is_none() || known.view.page == page {
                return News::None;
            }
            // A page with the human's logins never comes to where agents are free, nor the other way:
            // its webview keeps the jar it was made with.
            let jar = |page: &Option<PageId>| page.as_ref().map(|page| page.place.jar());
            if known.view.page.is_some() && jar(&known.view.page) != jar(&page) {
                eprintln!("[Preview] refused to move {label} to a place with other logins");
                return News::None;
            }
            let before = std::mem::replace(&mut known.view.page, page);
            return if before.is_some() { News::Moved } else { News::Made };
        }
        let made = inner.next();
        let view = PageView { slot: slot.into(), page, asked: None, here: None, file: None, title: None, open: false, shown: 0 };
        inner.pages.insert(label, Page { window: window.into(), view, made, used: 0 });
        News::Made
    }

    fn page_of(&self, label: &str) -> Option<(String, PageId)> {
        let inner = self.lock();
        let page = inner.pages.get(label)?;
        Some((page.window.clone(), page.view.page.clone()?))
    }

    fn change(&self, label: &str, with: impl FnOnce(&mut PageView)) {
        if let Some(page) = self.lock().pages.get_mut(label) {
            with(&mut page.view);
        }
    }

    /// Its webview is sent to `asked`: what was known of the last page does not count.
    pub fn sent(&self, label: &str, asked: &str) {
        self.change(label, |page| {
            (page.asked, page.here, page.file, page.title, page.open) = (Some(asked.into()), None, None, None, true);
        });
    }

    /// A page load event. WebKit's own pages (`about:blank`) are no place to go back to.
    pub fn loaded(&self, label: &str, url: &Url, file: Option<String>) {
        if !matches!(url.scheme(), "http" | "https" | "file") {
            return;
        }
        self.change(label, |page| {
            if page.here.as_deref() != Some(url.as_str()) {
                page.title = None;
            }
            (page.here, page.file) = (Some(url.to_string()), file);
        });
    }

    pub fn titled(&self, label: &str, title: &str) {
        self.change(label, |page| page.title = Some(title.into()));
    }

    /// The human sees it now.
    pub fn shown(&self, label: &str) {
        let mut inner = self.lock();
        let turn = inner.next();
        if let Some(page) = inner.pages.get_mut(label) {
            page.view.shown = turn;
        }
    }

    pub fn hold(&self, label: &str, on: bool) {
        let mut inner = self.lock();
        if on {
            inner.held.insert(label.into());
        } else {
            inner.held.remove(label);
        }
    }

    /// `label` is in use now. Returns the pages to close for it, oldest first: never one that is
    /// held or `busy`, so there may stay more than the budget.
    fn touch(&self, label: &str, busy: impl Fn(&str) -> bool) -> Vec<String> {
        let mut inner = self.lock();
        let turn = inner.next();
        if let Some(page) = inner.pages.get_mut(label) {
            page.used = turn;
        }
        let place = |page: &Page| page.view.page.as_ref().map_or(Place::Chat, |page| page.place);
        let here = inner.pages.get(label).map_or(Place::Chat, place);
        let mut open: Vec<_> = inner.pages.iter().filter(|(_, page)| page.view.open && place(page).jar() == here.jar()).map(|(label, page)| (page.used, label.clone())).collect();
        open.sort();
        let over = open.len().saturating_sub(here.budget());
        let spare = |it: &String| it != label && !inner.held.contains(it) && !busy(it);
        open.into_iter().map(|(_, it)| it).filter(spare).take(over).collect()
    }

    /// Closed to save memory: its place opens it again where it was. Returns that address.
    fn asleep(&self, label: &str) -> Option<String> {
        let mut inner = self.lock();
        let view = &mut inner.pages.get_mut(label)?.view;
        view.open = false;
        if let Some(at) = view.file.take().or(view.here.take()) {
            view.asked = Some(at);
        }
        view.asked.clone()
    }

    /// Closed for good. Whose it was stays known: an agent's last step there still has a chat.
    pub fn closed(&self, label: &str) {
        self.change(label, |page| {
            (page.asked, page.here, page.file, page.title, page.open, page.shown) = (None, None, None, None, false, 0);
        });
        self.hold(label, false);
    }

    /// The UI of `window` starts again: nothing of it is on screen. Returns its browsers.
    fn restarted(&self, window: &str) -> Vec<String> {
        let mut inner = self.lock();
        let labels: Vec<String> = inner.pages.iter().filter(|(_, page)| page.window == window).map(|(label, _)| label.clone()).collect();
        for label in &labels {
            inner.held.remove(label);
        }
        labels
    }

    /// The window is gone, and its webviews with it.
    pub fn window_closed(&self, window: &str) {
        let mut inner = self.lock();
        inner.pages.retain(|_, page| page.window != window);
        let Inner { pages, held, .. } = &mut *inner;
        held.retain(|label| pages.contains_key(label));
    }

    /// Each terminal with an open Canvas browser, and where that is: its agent's own page, else the
    /// one the human saw last. In terminal order.
    pub fn canvas_browsers(&self) -> Vec<(String, Option<String>)> {
        let inner = self.lock();
        let mut open: Vec<_> = inner
            .pages
            .values()
            .filter(|it| it.view.open)
            .filter_map(|it| it.view.page.as_ref().filter(|page| page.place == Place::Canvas).map(|page| (&page.id, !page.agent, u64::MAX - it.view.shown, &it.view)))
            .collect();
        open.sort_by_key(|(id, human, unseen, _)| (*id, *human, *unseen));
        open.dedup_by_key(|(id, ..)| *id);
        open.into_iter().map(|(id, _, _, view)| (id.clone(), view.file.clone().or(view.here.clone()).or(view.asked.clone()))).collect()
    }

    /// The browsers of `window`, in the order they were made.
    pub fn snapshot(&self, window: &str) -> Vec<PageView> {
        let inner = self.lock();
        let mut all: Vec<&Page> = inner.pages.values().filter(|page| page.window == window).collect();
        all.sort_by_key(|page| page.made);
        all.into_iter().map(|page| page.view.clone()).collect()
    }
}

/// The page record, for code that also runs without one (a test, an early event).
pub(crate) fn pages<R: Runtime, M: Manager<R>>(manager: &M) -> Option<tauri::State<'_, BrowserPages>> {
    manager.try_state::<BrowserPages>()
}

/// Remembers whose browser `slot` is. When the human moved it to another place, the agent it was
/// shared with loses it, and "Allow here" ends: the next one asks for itself.
pub(crate) fn know<R: Runtime>(app: &AppHandle<R>, window: &str, slot: &str, page: Option<PageId>) {
    if pages(app).is_some_and(|pages| pages.know(window, slot, page) == News::Moved) {
        let label = embedded_browser_preview_slot_label(window, Some(slot));
        agents(app).moved(&label);
        targets(app).revoke_read(&label);
    }
}

/// Where the page in `label` is; `None` while nobody said.
pub(crate) fn place_of<R: Runtime, M: Manager<R>>(app: &M, label: &str) -> Option<Place> {
    pages(app).and_then(|pages| pages.page_of(label)).map(|(_, page)| page.place)
}

/// The agent's own page, not one of the human's.
pub(crate) fn is_agents<R: Runtime>(app: &AppHandle<R>, label: &str) -> bool {
    pages(app).and_then(|pages| pages.page_of(label)).is_some_and(|(_, page)| page.agent)
}

/// The key of what belongs to a whole chat, for any tab of it: its name as a label. A page in Code
/// has a key of its own, also one that came from a chat and still has that chat's name. The UI makes
/// the same key (`chatOfSlot` in `domain/page-id.ts`).
pub(crate) fn chat_of<R: Runtime>(app: &AppHandle<R>, label: &str) -> String {
    match pages(app).and_then(|pages| pages.page_of(label)) {
        Some((window, PageId { place: Place::Chat, id, .. })) => embedded_browser_preview_slot_label(&window, Some(&id)),
        Some(_) => format!("{label}-in-code"),
        None => label.to_string(),
    }
}

/// The label of the own tab of the agent in Code pane `by`: the one made last, open or not.
pub(crate) fn code_agent_label<R: Runtime>(app: &AppHandle<R>, window: &str, by: &str) -> Option<String> {
    let last = pages(app)?.snapshot(window).into_iter().rfind(|view| view.page.as_ref().is_some_and(|page| page.agent && page.by.as_deref() == Some(by)))?;
    Some(embedded_browser_preview_slot_label(window, Some(&last.slot)))
}

/// The slot of the agent's own tab in `chat`. The UI makes the same name (`domain/page-id.ts`).
fn agent_slot(chat: &str) -> String {
    format!("{chat}-agent")
}

/// The label of the own tab of the agent in Canvas terminal `terminal`, whether or not it exists yet.
pub(crate) fn canvas_agent_label(window: &str, terminal: &str) -> String {
    agent_label(window, &format!("canvas-{terminal}"))
}

/// The label of the agent's own tab in `chat`, whether or not it exists yet.
pub(crate) fn agent_label(window: &str, chat: &str) -> String {
    embedded_browser_preview_slot_label(window, Some(&agent_slot(chat)))
}

/// The agent of `chat` begins to use a tab of its own: from here on its label says whose it is.
pub(crate) fn agent_begins<R: Runtime>(app: &AppHandle<R>, window: &str, chat: &str) {
    let page = PageId { place: Place::Chat, id: chat.into(), agent: true, by: None };
    let slot = agent_slot(chat);
    if pages(app).is_some_and(|pages| pages.know(window, &slot, Some(page.clone())) != News::None) {
        let _ = app.emit(MADE_EVENT, json!({ "label": embedded_browser_preview_slot_label(window, Some(&slot)), "page": page }));
    }
}

/// `label` has a page in use now, so the ones that no longer fit close.
pub(crate) fn make_room<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let Some(pages) = pages(app) else { return };
    let targets = targets(app);
    for old in pages.touch(label, |it| targets.is_awake(it)) {
        let at = pages.asleep(&old);
        if let Err(err) = lifecycle::close(app, &old, app.get_webview(&old)) {
            eprintln!("[Preview] could not close a page to save memory: {err}");
        }
        let _ = app.emit(CLOSED_EVENT, json!({ "label": old, "url": at }));
    }
}

/// The UI of a window loads again. Its browsers are native views over it: with no bar to place
/// them they would lie on top of the new UI, so they park until a bar shows them.
pub(crate) fn ui_restarted<R: Runtime>(ui: &Webview<R>) {
    let app = ui.app_handle();
    let Some(pages) = pages(app) else { return };
    for label in pages.restarted(ui.window().label()) {
        let webview = app.get_webview(&label);
        agents(app).unmount(&label, webview.is_some());
        let Some(webview) = webview else { continue };
        // Not from here: this runs inside WebKit's own callback.
        tauri::async_runtime::spawn(async move {
            if let Err(err) = lifecycle::park(&webview) {
                eprintln!("[Preview] could not park a page of the last UI: {err}");
            }
        });
    }
}

#[cfg(test)]
#[path = "browser_pages/tests.rs"]
mod tests;
