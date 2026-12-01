//! What the app knows about each embedded browser, apart from the webview itself: where it
//! belongs, whether it is parked off-window, which address it was last sent to, and whether the
//! human has the pick overlay on. Keyed by webview label.
//!
//! Plain state with no webview in it, so every rule here is testable without a window. The
//! browser modules ask it what to do and then do it to the webview.
use crate::browser_preview::BrowserPreviewBounds;
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use tauri::Url;

/// Who a browser belongs to. This decides its cookie jar and where a pick from it goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Owner {
    /// A Chat or Code Preview. Its picks go to `browser_preview_emit_annotation`.
    Preview,
    /// A Canvas Browser node paired with a terminal. Its picks go to
    /// `emit_canvas_browser_annotation`, which needs the terminal id.
    Canvas { terminal_id: String },
}

/// A cookie and storage jar. Decided 2026-12-01: the jars stay apart, so a login made in a
/// Preview is never handed to an agent.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Jar {
    /// The human's own browsing: Preview's private jar.
    User,
    /// What agents drive: the app's default jar.
    Agent,
}

impl Owner {
    pub fn jar(&self) -> Jar {
        match self {
            Owner::Preview => Jar::User,
            Owner::Canvas { .. } => Jar::Agent,
        }
    }
}

/// One embedded browser.
///
/// A hidden WKWebView (`setHidden`) still takes file drags on macOS: a chat's hidden Preview
/// swallowed every image dragged over its old box (2026-11-03, `[DEBUG-drop]` trace), so hiding
/// also parks it out of the window, and `bounds` keeps where it goes back to.
#[derive(Debug, Clone)]
struct Target {
    owner: Owner,
    bounds: BrowserPreviewBounds,
    parked: bool,
    /// The address last asked for, and whether a page from it has committed yet.
    url: Option<Url>,
    committed: bool,
    /// The pick overlay is on: it goes back on each new document.
    picking: bool,
    /// The human let an agent read this browser (Chat and Code only; step 7).
    read_grant: Option<ReadGrant>,
}

/// Who the human let read a browser: the agent of one chat, or the agents of one Code workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Grantee {
    Chat(String),
    Workspace(String),
}

/// A human's "let the agent read this page", for one site (decided 2026-12-01, option A): it ends
/// when the browser commits a page from another origin.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadGrant {
    pub grantee: Grantee,
    /// `scheme://host[:port]` of the page it was given on.
    pub origin: String,
}

/// An agent asking to read: the chat it runs in, and the Code workspace its pane is in.
#[derive(Debug, Clone, Default)]
pub struct Reader {
    pub chat: Option<String>,
    pub workspace: Option<String>,
}

impl Reader {
    fn may_read(&self, grant: &ReadGrant) -> bool {
        match &grant.grantee {
            Grantee::Chat(id) => self.chat.as_deref() == Some(id.as_str()),
            Grantee::Workspace(id) => self.workspace.as_deref() == Some(id.as_str()),
        }
    }
}

/// `scheme://host[:port]`, the unit a read grant covers. `None` for pages with no real origin.
pub fn origin_of(url: &Url) -> Option<String> {
    let origin = url.origin();
    origin.is_tuple().then(|| origin.ascii_serialization())
}

/// Every embedded browser the app placed. Managed as Tauri state.
#[derive(Debug, Default)]
pub struct BrowserTargetRegistry {
    targets: Mutex<HashMap<String, Target>>,
    /// Woken on each `opened`, for a caller waiting until a browser really exists.
    opened_signal: tokio::sync::Notify,
}

impl BrowserTargetRegistry {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Target>> {
        self.targets.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A new browser was added at `bounds` and sent to `url`. Nothing has committed yet.
    pub fn opened(&self, label: &str, owner: Owner, bounds: BrowserPreviewBounds, url: Url) {
        self.lock().insert(
            label.to_string(),
            Target {
                owner,
                bounds,
                parked: false,
                url: Some(url),
                committed: false,
                picking: false,
                read_grant: None,
            },
        );
        self.opened_signal.notify_waiters();
    }

    /// Waits up to `budget` for a browser `label` to exist. True at once if it already does.
    pub async fn wait_until_open(&self, label: &str, budget: std::time::Duration) -> bool {
        let deadline = tokio::time::Instant::now() + budget;
        loop {
            // Listening before the check, so an `opened` between the two is not missed.
            let notified = self.opened_signal.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.owner(label).is_some() {
                return true;
            }
            if tokio::time::timeout_at(deadline, notified).await.is_err() {
                return false;
            }
        }
    }

    /// Every open Canvas browser: its terminal and the address it was last sent to.
    pub fn canvas_browsers(&self) -> Vec<(String, Option<Url>)> {
        let mut found: Vec<(String, Option<Url>)> = self
            .lock()
            .values()
            .filter_map(|target| match &target.owner {
                Owner::Canvas { terminal_id } => Some((terminal_id.clone(), target.url.clone())),
                Owner::Preview => None,
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0));
        found
    }

    pub fn owner(&self, label: &str) -> Option<Owner> {
        self.lock().get(label).map(|target| target.owner.clone())
    }

    /// An open browser was sent to a new address. Nothing from it has committed yet.
    pub fn navigated(&self, label: &str, url: Url) {
        if let Some(target) = self.lock().get_mut(label) {
            target.url = Some(url);
            target.committed = false;
        }
    }

    /// A page load event. `started` is WebKit's commit: from then on the page has an address
    /// Reload can repeat. Returns whether to put the pick overlay back on the new document.
    pub fn page_load(&self, label: &str, started: bool) -> bool {
        match self.lock().get_mut(label) {
            Some(target) if started => {
                target.committed = true;
                false
            }
            Some(target) => target.picking,
            None => false,
        }
    }

    /// The address Reload must load again, when the first load failed and left no page:
    /// WebKit's own reload is then a no-op. `None` means an ordinary reload.
    pub fn reload_address(&self, label: &str) -> Option<Url> {
        self.lock().get(label).filter(|target| !target.committed).and_then(|target| target.url.clone())
    }

    /// New bounds for a browser. Returns whether to apply them now: a parked browser keeps its
    /// place off-window and takes them when shown again.
    pub fn set_bounds(&self, label: &str, bounds: BrowserPreviewBounds) -> bool {
        let mut targets = self.lock();
        // Only a Preview is placed before it is known here (an older open, before this registry).
        let target = targets.entry(label.to_string()).or_insert(Target {
            owner: Owner::Preview,
            bounds,
            parked: false,
            url: None,
            committed: true,
            picking: false,
            read_grant: None,
        });
        target.bounds = bounds;
        !target.parked
    }

    pub fn park(&self, label: &str) {
        if let Some(target) = self.lock().get_mut(label) {
            target.parked = true;
        }
    }

    /// Shows a browser again. Returns the bounds to move it back to, if it was parked.
    pub fn unpark(&self, label: &str) -> Option<BrowserPreviewBounds> {
        self.lock().get_mut(label).and_then(|target| {
            let was = target.parked;
            target.parked = false;
            was.then_some(target.bounds)
        })
    }

    pub fn is_parked(&self, label: &str) -> bool {
        self.lock().get(label).is_some_and(|target| target.parked)
    }

    /// Whether the human has the pick overlay on in this browser. A pick is sent to the agent as
    /// the human's own words, so one from a page that is not being picked in is a forgery.
    pub fn is_picking(&self, label: &str) -> bool {
        self.lock().get(label).is_some_and(|target| target.picking)
    }

    pub fn set_picking(&self, label: &str, on: bool) {
        if let Some(target) = self.lock().get_mut(label) {
            target.picking = on;
        }
    }

    pub fn remove(&self, label: &str) {
        self.lock().remove(label);
    }

    /// Lets `grantee` read a Chat or Code browser on the site of `page`. Refused for a Canvas
    /// browser (its agent drives it already), and for a page with no real origin.
    pub fn grant_read(&self, label: &str, grantee: Grantee, page: &Url) -> Option<ReadGrant> {
        let origin = origin_of(page)?;
        let mut targets = self.lock();
        let target = targets.get_mut(label).filter(|t| t.owner == Owner::Preview)?;
        let grant = ReadGrant { grantee, origin };
        target.read_grant = Some(grant.clone());
        Some(grant)
    }

    pub fn revoke_read(&self, label: &str) {
        if let Some(target) = self.lock().get_mut(label) {
            target.read_grant = None;
        }
    }

    pub fn read_grant(&self, label: &str) -> Option<ReadGrant> {
        self.lock().get(label).and_then(|t| t.read_grant.clone())
    }

    /// A page from `page` committed. A grant for another site ends here; returns it when it did.
    pub fn committed_page(&self, label: &str, page: &Url) -> Option<ReadGrant> {
        let mut targets = self.lock();
        let target = targets.get_mut(label)?;
        let grant = target.read_grant.as_ref()?;
        if origin_of(page).as_deref() == Some(grant.origin.as_str()) {
            return None;
        }
        target.read_grant.take()
    }

    /// The browsers `reader` may read now: label and grant, sorted by label.
    pub fn readable_by(&self, reader: &Reader) -> Vec<(String, ReadGrant)> {
        let mut found: Vec<(String, ReadGrant)> = self
            .lock()
            .iter()
            .filter_map(|(label, t)| t.read_grant.clone().map(|g| (label.clone(), g)))
            .filter(|(_, grant)| reader.may_read(grant))
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0));
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LABEL: &str = "main-preview";

    fn bounds(x: f64) -> BrowserPreviewBounds {
        BrowserPreviewBounds { x, y: 10.0, width: 400.0, height: 300.0 }
    }

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    fn opened() -> BrowserTargetRegistry {
        let registry = BrowserTargetRegistry::default();
        registry.opened(LABEL, Owner::Preview, bounds(0.0), url("http://localhost:3000/"));
        registry
    }

    #[test]
    fn unpark_puts_a_browser_back_where_it_was() {
        let registry = opened();
        registry.park(LABEL);
        assert_eq!(registry.unpark(LABEL).map(|b| b.x), Some(0.0));
        // Shown already: nothing to move.
        assert!(registry.unpark(LABEL).is_none());
    }

    #[test]
    fn bounds_set_while_parked_wait_for_unpark() {
        let registry = opened();
        registry.park(LABEL);
        assert!(!registry.set_bounds(LABEL, bounds(50.0)), "a parked browser must stay off-window");
        assert_eq!(registry.unpark(LABEL).map(|b| b.x), Some(50.0));
        assert!(registry.set_bounds(LABEL, bounds(60.0)), "a shown browser takes bounds at once");
    }

    #[test]
    fn parked_is_reported_until_unpark() {
        let registry = opened();
        assert!(!registry.is_parked(LABEL));
        registry.park(LABEL);
        assert!(registry.is_parked(LABEL));
        registry.unpark(LABEL);
        assert!(!registry.is_parked(LABEL));
        assert!(!registry.is_parked("never-opened"));
    }

    #[test]
    fn unpark_of_an_unknown_browser_moves_nothing() {
        assert!(BrowserTargetRegistry::default().unpark("never-opened").is_none());
    }

    #[test]
    fn reload_after_a_failed_first_load_loads_the_address_again() {
        let registry = opened();
        assert_eq!(registry.reload_address(LABEL), Some(url("http://localhost:3000/")));
        // The finished event of a failed load does not commit.
        assert!(!registry.page_load(LABEL, false));
        assert!(registry.reload_address(LABEL).is_some());
        registry.page_load(LABEL, true);
        assert_eq!(registry.reload_address(LABEL), None, "a committed page uses WebKit's reload");
    }

    #[test]
    fn navigate_waits_for_the_new_page_to_commit() {
        let registry = opened();
        registry.page_load(LABEL, true);
        registry.navigated(LABEL, url("http://localhost:5173/"));
        assert_eq!(registry.reload_address(LABEL), Some(url("http://localhost:5173/")));
    }

    #[test]
    fn a_browser_seen_first_by_its_bounds_reloads_normally() {
        let registry = BrowserTargetRegistry::default();
        assert!(registry.set_bounds(LABEL, bounds(0.0)));
        assert_eq!(registry.reload_address(LABEL), None);
    }

    #[test]
    fn a_pick_counts_only_while_the_overlay_is_on() {
        let registry = opened();
        assert!(!registry.is_picking(LABEL), "a page cannot send a pick on its own");
        registry.set_picking(LABEL, true);
        assert!(registry.is_picking(LABEL));
        registry.set_picking(LABEL, false);
        assert!(!registry.is_picking(LABEL));
        assert!(!registry.is_picking("never-opened"));
        registry.set_picking("never-opened", true);
        assert!(!registry.is_picking("never-opened"), "picking needs an open browser");
    }

    #[test]
    fn the_overlay_goes_back_on_each_new_document_while_picking() {
        let registry = opened();
        assert!(!registry.page_load(LABEL, false));
        registry.set_picking(LABEL, true);
        assert!(!registry.page_load(LABEL, true), "the overlay waits for the document to finish");
        assert!(registry.page_load(LABEL, false));
    }

    #[test]
    fn each_owner_keeps_its_own_jar() {
        assert_eq!(Owner::Preview.jar(), Jar::User);
        assert_eq!(Owner::Canvas { terminal_id: "node-1".into() }.jar(), Jar::Agent);
        let registry = BrowserTargetRegistry::default();
        let canvas = Owner::Canvas { terminal_id: "node-1".into() };
        registry.opened("canvas-browser-node-1", canvas.clone(), bounds(0.0), url("https://example.com/"));
        assert_eq!(registry.owner("canvas-browser-node-1"), Some(canvas));
        assert_eq!(registry.owner("never-opened"), None);
    }

    #[test]
    fn canvas_browsers_lists_only_canvas_ones() {
        let registry = opened();
        let canvas = Owner::Canvas { terminal_id: "term.1".into() };
        registry.opened("canvas-browser-term_1", canvas, bounds(0.0), url("http://localhost:5173/"));
        assert_eq!(
            registry.canvas_browsers(),
            vec![("term.1".to_string(), Some(url("http://localhost:5173/")))],
            "the terminal id as given, not the label's cleaned form"
        );
    }

    #[test]
    fn a_read_grant_covers_one_site_and_ends_on_another() {
        let registry = opened();
        let chat = Grantee::Chat("chat-1".into());
        let grant = registry.grant_read(LABEL, chat.clone(), &url("http://localhost:3000/a")).unwrap();
        assert_eq!(grant.origin, "http://localhost:3000");
        // Same site, another page: still allowed.
        assert_eq!(registry.committed_page(LABEL, &url("http://localhost:3000/b?x=1")), None);
        assert!(registry.read_grant(LABEL).is_some());
        // Another port is another site.
        assert_eq!(registry.committed_page(LABEL, &url("http://localhost:5173/")), Some(grant));
        assert_eq!(registry.read_grant(LABEL), None);
        assert_eq!(registry.committed_page(LABEL, &url("http://localhost:3000/")), None, "nothing left to end");
    }

    #[test]
    fn only_the_grantee_reads() {
        let registry = opened();
        registry.grant_read(LABEL, Grantee::Workspace("ws-1".into()), &url("http://localhost:3000/"));
        let in_ws = Reader { chat: None, workspace: Some("ws-1".into()) };
        let elsewhere = Reader { chat: Some("ws-1".into()), workspace: Some("ws-2".into()) };
        assert_eq!(registry.readable_by(&in_ws).len(), 1);
        assert!(registry.readable_by(&elsewhere).is_empty(), "a chat id equal to the workspace id is not the workspace");
        assert!(registry.readable_by(&Reader::default()).is_empty());
        registry.revoke_read(LABEL);
        assert!(registry.readable_by(&in_ws).is_empty());
    }

    #[test]
    fn a_canvas_browser_or_a_page_without_origin_takes_no_grant() {
        let registry = opened();
        let canvas = Owner::Canvas { terminal_id: "t".into() };
        registry.opened("canvas-browser-t", canvas, bounds(0.0), url("http://localhost:3000/"));
        let chat = Grantee::Chat("c".into());
        assert_eq!(registry.grant_read("canvas-browser-t", chat.clone(), &url("http://localhost:3000/")), None);
        assert_eq!(registry.grant_read(LABEL, chat.clone(), &url("about:blank")), None);
        assert_eq!(registry.grant_read("never-opened", chat, &url("http://localhost:3000/")), None);
    }

    #[test]
    fn reopening_a_browser_drops_its_grant() {
        let registry = opened();
        registry.grant_read(LABEL, Grantee::Chat("c".into()), &url("http://localhost:3000/"));
        registry.opened(LABEL, Owner::Preview, bounds(0.0), url("http://localhost:3000/"));
        assert_eq!(registry.read_grant(LABEL), None);
    }

    #[tokio::test]
    async fn waiting_for_a_browser_ends_when_it_opens() {
        let registry = std::sync::Arc::new(BrowserTargetRegistry::default());
        let waiter = {
            let registry = registry.clone();
            tokio::spawn(async move { registry.wait_until_open(LABEL, std::time::Duration::from_secs(5)).await })
        };
        tokio::task::yield_now().await;
        registry.opened(LABEL, Owner::Preview, bounds(0.0), url("http://localhost:3000/"));
        assert!(waiter.await.unwrap());
        // Open already: no wait at all.
        assert!(registry.wait_until_open(LABEL, std::time::Duration::ZERO).await);
    }

    #[tokio::test]
    async fn waiting_for_a_browser_that_never_opens_gives_up() {
        let registry = BrowserTargetRegistry::default();
        registry.opened("another", Owner::Preview, bounds(0.0), url("http://localhost:3000/"));
        assert!(!registry.wait_until_open(LABEL, std::time::Duration::from_millis(30)).await);
    }

    #[test]
    fn close_forgets_the_browser() {
        let registry = opened();
        registry.set_picking(LABEL, true);
        registry.park(LABEL);
        registry.remove(LABEL);
        assert!(!registry.is_picking(LABEL));
        assert!(registry.unpark(LABEL).is_none());
        assert_eq!(registry.reload_address(LABEL), None);
    }
}
