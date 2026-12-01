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

/// One embedded browser.
///
/// A hidden WKWebView (`setHidden`) still takes file drags on macOS: a chat's hidden Preview
/// swallowed every image dragged over its old box (2026-11-03, `[DEBUG-drop]` trace), so hiding
/// also parks it out of the window, and `bounds` keeps where it goes back to.
#[derive(Debug, Clone)]
struct Target {
    bounds: BrowserPreviewBounds,
    parked: bool,
    /// The address last asked for, and whether a page from it has committed yet.
    url: Option<Url>,
    committed: bool,
    /// The pick overlay is on: it goes back on each new document.
    picking: bool,
}

/// Every embedded browser the app placed. Managed as Tauri state.
#[derive(Debug, Default)]
pub struct BrowserTargetRegistry {
    targets: Mutex<HashMap<String, Target>>,
}

impl BrowserTargetRegistry {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Target>> {
        self.targets.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// A new browser was added at `bounds` and sent to `url`. Nothing has committed yet.
    pub fn opened(&self, label: &str, bounds: BrowserPreviewBounds, url: Url) {
        self.lock().insert(
            label.to_string(),
            Target { bounds, parked: false, url: Some(url), committed: false, picking: false },
        );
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
        let target = targets.entry(label.to_string()).or_insert(Target {
            bounds,
            parked: false,
            url: None,
            committed: true,
            picking: false,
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
        registry.opened(LABEL, bounds(0.0), url("http://localhost:3000/"));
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
