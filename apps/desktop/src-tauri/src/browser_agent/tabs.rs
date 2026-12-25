//! Whose tab is whose in a Lotus Browser (mockups/browser-tabs-agent.html).
//!
//! An agent that names no tab opens pages in its own, so it never takes away the page the human reads. Whose a
//! tab is stands in `browser_pages`; the frontend's half is `domain/preview-tabs.ts`.

use axum::http::StatusCode;
use tauri::{AppHandle, Manager, Runtime};

use super::{agents, choose_target, Bound, BrowserAgents, Refused};
use crate::browser_agent_policy::PAUSED;
use crate::browser_targets::{Grantee, Reader};

const LOST: &str = "Your own page is closed: the human closed it, or Lotus did to save memory. Open it again with \
lotus_browser_navigate. To use the human's page instead, name it as `target` (see lotus_browser_targets).";

impl BrowserAgents {
    /// The agent's tab while the human looks at another one: a question about it has a place to
    /// show (its tab), but no bar loads its pages.
    pub fn bind_aside(&self, label: &str, grantee: Grantee, name: String) {
        self.bind(label, Some((grantee, name)));
        if let Some(bound) = self.lock().bound.get_mut(label) {
            bound.aside = true;
        }
    }

    /// The human moved this page to another place: it is no longer shared with the agent there, whose
    /// open questions about it end.
    pub(crate) fn moved(&self, label: &str) {
        let mut inner = self.lock();
        inner.bound.remove(label);
        inner.asks.retain(|_, ask| ask.view.label != label);
    }

    /// The agent opens a page in its tab again.
    pub(crate) fn found(&self, label: &str) {
        self.lock().lost.remove(label);
    }
}

/// The browsers meant by a request that names none. `open`: each label, and whether its bar shows.
/// `own`: the agent's own tab.
fn meant(open: Vec<(String, bool)>, own: Option<&str>, lost: bool) -> Result<Vec<String>, Refused> {
    if let Some((own, _)) = open.iter().find(|(label, _)| Some(label.as_str()) == own) {
        return Ok(vec![own.clone()]);
    }
    // Never a silent step to the human's page: a click meant for its own would land there.
    if lost {
        return Err((StatusCode::CONFLICT, LOST.into()));
    }
    let any_shown = open.iter().any(|(_, shown)| *shown);
    Ok(open.into_iter().filter(|(_, shown)| *shown || !any_shown).map(|(label, _)| label).collect())
}

/// The open browser a request goes to: the one it names; else the agent's own tab, or before it has
/// one, the tab the human looks at.
pub(crate) fn pick<R: Runtime>(app: &AppHandle<R>, reader: &Reader, asked: Option<&str>) -> Result<String, Refused> {
    let agents = agents(app);
    let open: Vec<String> = agents.shared_with(reader).into_iter().filter(|label| app.get_webview(label).is_some()).collect();
    if asked.is_some_and(|t| !t.trim().is_empty()) {
        return choose_target(&open, asked);
    }
    let own = crate::browser_agent_nav::own_label(app, reader);
    let lost = own.as_ref().is_some_and(|own| agents.lock().lost.contains(own));
    let open = open.into_iter().map(|label| (agents.bound(&label).is_some_and(|b| b.on_screen()), label)).map(|(shown, label)| (label, shown));
    choose_target(&meant(open.collect(), own.as_deref(), lost)?, None)
}

/// Whose tab `label` is, as `reader`'s agent sees it.
pub(crate) fn owner<R: Runtime>(app: &AppHandle<R>, reader: &Reader, label: &str) -> &'static str {
    if crate::browser_agent_nav::own_label(app, reader).as_deref() == Some(label) {
        "you"
    } else if crate::browser_pages::is_agents(app, label) {
        "another agent"
    } else {
        "human"
    }
}

/// What a "no" means: they may have said it by taking the page over.
pub(crate) fn said_no<R: Runtime>(app: &AppHandle<R>, label: &str, why: String) -> Refused {
    let taken = agents(app).bound(label).is_some_and(|b| b.paused);
    (StatusCode::FORBIDDEN, if taken { PAUSED.into() } else { why })
}

impl Bound {
    /// Its bar is in the window and shows this very page.
    pub fn on_screen(&self) -> bool {
        self.mounted && !self.aside
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHAT: &str = "lotus-browser-embed-main--0a1b-22";

    fn open(all: &[(&str, bool)]) -> Vec<(String, bool)> {
        all.iter().map(|(tab, shown)| (format!("{CHAT}{tab}"), *shown)).collect()
    }

    #[test]
    fn an_agent_means_its_own_tab_then_the_one_on_screen() {
        let label = |tab: &str| format!("{CHAT}{tab}");
        assert_eq!(meant(open(&[("", true), ("-agent", false)]), Some(&label("-agent")), false).unwrap(), [label("-agent")]);
        assert_eq!(meant(open(&[("", false), ("-t2", true)]), Some(&label("-agent")), false).unwrap(), [label("-t2")]);
        assert_eq!(meant(open(&[("", false), ("-t2", false)]), Some(&label("-agent")), false).unwrap().len(), 2);
    }

    #[test]
    fn a_closed_page_is_not_swapped_for_the_humans() {
        let own = format!("{CHAT}-agent");
        assert_eq!(meant(open(&[("", true)]), Some(&own), true).unwrap_err().0, StatusCode::CONFLICT);

        let agents = BrowserAgents::default();
        agents.bind_aside(&own, Grantee::Chat("c1".into()), "Mio".into());
        agents.closed(&own, true);
        assert!(agents.lock().lost.contains(&own));
        agents.found(&own);
        assert!(agents.lock().lost.is_empty());
        agents.closed(CHAT, false);
        assert!(agents.lock().lost.is_empty(), "the human's own tab");
    }

    #[test]
    fn a_tab_aside_can_ask_but_has_no_bar_of_its_own() {
        let agents = BrowserAgents::default();
        agents.bind_aside("a", Grantee::Chat("c1".into()), "Mio".into());
        assert!(agents.bound("a").is_some_and(|b| b.mounted && !b.on_screen()));
        agents.bind("a", Some((Grantee::Chat("c1".into()), "Mio".into())));
        assert!(agents.bound("a").is_some_and(|b| b.on_screen()));
    }
}
