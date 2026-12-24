//! Whose tab is whose in a chat's Preview (mockups/browser-tabs.html).
//!
//! The human's first tab uses the chat id as its slot, their later ones `<chat>-t2`, `-t3`…, and
//! the agent's own tab `<chat>-agent`. An agent opens pages only in its own tab, so it never takes
//! away the page the human reads. The frontend's half is `domain/preview-tabs.ts`.

use axum::http::StatusCode;
use tauri::{AppHandle, Manager, Runtime};

use super::{agents, choose_target, Bound, BrowserAgents, Refused};
use crate::browser_agent_policy::PAUSED;
use crate::browser_targets::{Grantee, Reader};

const AGENT_TAB: &str = "-agent";
/// A Code pane's slot; its cell id may end in anything.
const CODE_SLOT: &str = "--code-";

const LOST: &str = "Your own page is closed: the human closed it, or Lotus did to save memory. Open it again with \
lotus_browser_navigate. To use the human's page instead, name it as `target` (see lotus_browser_targets).";

/// The label of the agent's own tab, from the label of the chat's first tab.
pub(crate) fn agent_tab(chat: &str) -> String {
    format!("{chat}{AGENT_TAB}")
}

pub(crate) fn is_agents(label: &str) -> bool {
    !label.contains(CODE_SLOT) && label.ends_with(AGENT_TAB)
}

/// The label of the chat's first tab, for any tab of it: what belongs to the whole chat is kept there.
pub(crate) fn chat_of(label: &str) -> &str {
    if label.contains(CODE_SLOT) {
        return label;
    }
    if let Some(chat) = label.strip_suffix(AGENT_TAB) {
        return chat;
    }
    match label.rsplit_once("-t") {
        Some((chat, n)) if !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()) => chat,
        _ => label,
    }
}

impl BrowserAgents {
    /// The agent's tab while the human looks at another one: a question about it has a place to
    /// show (its tab), but no bar loads its pages.
    pub fn bind_aside(&self, label: &str, grantee: Grantee, name: String) {
        self.bind(label, Some((grantee, name)));
        if let Some(bound) = self.lock().bound.get_mut(label) {
            bound.aside = true;
        }
    }

    /// The agent opens a page in its tab again.
    pub(crate) fn found(&self, label: &str) {
        self.lock().lost.remove(label);
    }
}

/// The browsers meant by a request that names none. `open`: each label, and whether its bar shows.
fn meant(open: Vec<(String, bool)>, lost: bool) -> Result<Vec<String>, Refused> {
    if let Some((own, _)) = open.iter().find(|(label, _)| is_agents(label)) {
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
    if reader.chat.is_none() || asked.is_some_and(|t| !t.trim().is_empty()) {
        return choose_target(&open, asked);
    }
    let lost = agents.lock().lost.iter().any(|label| Some(label) == crate::browser_agent_nav::agent_label(reader).as_ref());
    let open = open.into_iter().map(|label| (agents.bound(&label).is_some_and(|b| b.on_screen()), label)).map(|(shown, label)| (label, shown));
    choose_target(&meant(open.collect(), lost)?, None)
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
    fn every_tab_leads_back_to_its_chat() {
        for tab in ["", "-agent", "-t2", "-t13"] {
            assert_eq!(chat_of(&format!("{CHAT}{tab}")), CHAT);
        }
        assert!(is_agents(&agent_tab(CHAT)));
        assert!(!is_agents(CHAT));
        let code = "lotus-browser-embed-main--code-my-agent";
        assert_eq!(chat_of(code), code);
        assert!(!is_agents(code));
    }

    #[test]
    fn an_agent_means_its_own_tab_then_the_one_on_screen() {
        let label = |tab: &str| format!("{CHAT}{tab}");
        assert_eq!(meant(open(&[("", true), ("-agent", false)]), false).unwrap(), [label("-agent")]);
        assert_eq!(meant(open(&[("", false), ("-t2", true)]), false).unwrap(), [label("-t2")]);
        assert_eq!(meant(open(&[("", false), ("-t2", false)]), false).unwrap().len(), 2);
    }

    #[test]
    fn a_closed_page_is_not_swapped_for_the_humans() {
        assert_eq!(meant(open(&[("", true)]), true).unwrap_err().0, StatusCode::CONFLICT);

        let agents = BrowserAgents::default();
        let own = agent_tab(CHAT);
        agents.bind_aside(&own, Grantee::Chat("c1".into()), "Mio".into());
        agents.closed(&own);
        assert!(agents.lock().lost.contains(&own));
        agents.found(&own);
        assert!(agents.lock().lost.is_empty());
        agents.closed(CHAT);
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
