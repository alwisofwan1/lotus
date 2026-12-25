//! An agent's page that loads with nobody looking at it.
//!
//! The bar of a Chat or Code browser loads a page only while it is on screen. An agent also works
//! while the human reads another chat, and then the bar took the address and loaded nothing, or
//! there was no bar at all (38% of `lotus_browser_navigate` calls failed, 2026-12). Here Lotus
//! loads the page itself, off-window and awake (`lifecycle::wake`), and tells the frontend
//! (`PAGE_EVENT`), so the human finds the same live page when they open that browser.

use axum::http::StatusCode;
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, Runtime, Url};
use tokio::time::{Duration, Instant};

use crate::browser_agent::{agents, Refused};
use crate::browser_preview::any_file::{serve_local_file, Files};
use crate::browser_preview::{
    browser_preview_reachable, embedded_browser_preview_label, lifecycle, note_sent,
    open_embedded_browser_preview, targets, BrowserPreviewBounds,
};
use crate::browser_targets::Reader;
use crate::canvas_browser_local_files::{is_file_url, map_local_file_url};

/// To every window: Lotus loaded `url` in browser `label` itself. `{label, slot, url}`.
pub const PAGE_EVENT: &str = "browser-preview-agent-page";

/// The window every Chat and Code browser lives in.
pub(super) const WINDOW: &str = "main";
/// How long a chat on screen has to show its Preview before Lotus loads the page without it.
pub(crate) const CHAT_BAR_WAIT: Duration = Duration::from_millis(1500);
/// How long a bar on screen has to make its first page.
const BAR_OPEN_WAIT: Duration = Duration::from_secs(3);
/// How long a local server that refuses may still be starting.
const SERVER_WAIT: Duration = Duration::from_secs(5);
const SERVER_POLL: Duration = Duration::from_millis(400);
/// A page made with no bar to size it: a common laptop viewport.
const SIZE: (f64, f64) = (1280.0, 800.0);

/// Where the agent works: what a page of its own needs when no bar can say it.
#[derive(Debug, Clone, Default)]
pub struct Home {
    /// Local files open only from inside this folder.
    pub folder: Option<String>,
    /// The agent's name, for a browser no bar has bound yet.
    pub name: Option<String>,
}

/// The agent's own tab in its chat's Preview or its Canvas browser, whether or not it exists yet.
pub fn agent_label(reader: &Reader) -> Option<String> {
    if let Some(terminal) = &reader.terminal {
        return Some(crate::browser_pages::canvas_agent_label(WINDOW, terminal));
    }
    reader.chat.as_deref().map(|chat| crate::browser_pages::agent_label(WINDOW, chat))
}

/// The own tab of the agent that asks, in its chat or in Code; it may be closed.
pub fn own_label<R: Runtime>(app: &AppHandle<R>, reader: &Reader) -> Option<String> {
    agent_label(reader).or_else(|| crate::browser_pages::code_agent_label(app, WINDOW, reader.pane.as_deref()?))
}

/// [`agent_label`], now that the agent uses that tab.
pub(super) fn agent_begins<R: Runtime>(app: &AppHandle<R>, reader: &Reader) -> Option<String> {
    crate::browser_pages::agent_begins(app, WINDOW, reader.chat.as_deref()?);
    agent_label(reader)
}

/// The slot in a label of the main window.
pub(super) fn slot_of(label: &str) -> Option<&str> {
    label.strip_prefix(&embedded_browser_preview_label(WINDOW))?.strip_prefix("--").filter(|slot| !slot.is_empty())
}

/// A `file://` address the agent may open: a real file inside its own folder.
pub(super) fn local_file(raw: &str, folder: Option<&str>) -> Result<Url, Refused> {
    let folder = folder.ok_or((
        StatusCode::BAD_REQUEST,
        "Local files open only from the folder of this chat or pane, and it has none on this Mac.".to_string(),
    ))?;
    let file = map_local_file_url(raw, std::path::Path::new(folder), "check", 0)
        .map_err(|err| (StatusCode::BAD_REQUEST, format!("{err} Lotus opens local files from {folder} only.")))?;
    Url::parse(&file.display).map_err(|err| (StatusCode::BAD_REQUEST, err.to_string()))
}

/// Waits for a local server that is still starting, and says plainly when a page cannot load.
pub(super) async fn reachable(url: &Url, deadline: Instant) -> Result<(), Refused> {
    let give_up = deadline.min(Instant::now() + SERVER_WAIT);
    loop {
        match browser_preview_reachable(url.to_string()).await {
            "refused" if Instant::now() + SERVER_POLL < give_up => tokio::time::sleep(SERVER_POLL).await,
            "ok" => return Ok(()),
            answer => return Err(unreachable(url, answer)),
        }
    }
}

fn unreachable(url: &Url, answer: &str) -> Refused {
    let host = url.host_str().unwrap_or_default();
    let place = url.port().map_or(host.to_string(), |port| format!("{host}:{port}"));
    let why = match answer {
        "refused" => format!("Nothing answers at {place}. Start its server (or check the port), then navigate again."),
        _ => format!("Can't find {place}. Check the address or the connection."),
    };
    (StatusCode::BAD_GATEWAY, why)
}

/// Whether the bar loads the page: it is mounted, and its page is on screen or not made yet.
pub(super) fn bar_loads(mounted: bool, exists: bool, parked: bool) -> bool {
    mounted && (!exists || !parked)
}

/// Sends browser `label` to `dest`: through its bar when that is on screen, else by Lotus itself.
pub(super) async fn load<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    label: &str,
    dest: &Url,
    home: &Home,
    deadline: Instant,
) -> Result<(), Refused> {
    agents(app).found(label);
    let exists = app.get_webview(label).is_some();
    let mounted = agents(app).bound(label).is_some_and(|b| b.on_screen());
    if bar_loads(mounted, exists, targets(app).is_parked(label)) {
        let _ = app.emit(super::NAVIGATE_EVENT, json!({ "label": label, "url": dest.to_string() }));
        let left = deadline.saturating_duration_since(Instant::now());
        if exists || targets(app).wait_until_open(label, BAR_OPEN_WAIT.min(left)).await {
            return Ok(());
        }
        // The bar is mounted but not on screen, so it kept the address and made no page.
    }
    load_here(app, reader, label, dest, home)
}

fn load_here<R: Runtime>(app: &AppHandle<R>, reader: &Reader, label: &str, dest: &Url, home: &Home) -> Result<(), Refused> {
    let failed = |why: String| (StatusCode::SERVICE_UNAVAILABLE, why);
    let slot = slot_of(label).ok_or_else(|| failed("Lotus cannot open a page in that browser.".into()))?;
    if let Some(webview) = app.get_webview(label) {
        let url = if is_file_url(dest.as_str()) {
            serve_local_file(app, label, dest.as_str(), Files::Inside(home.folder.as_deref())).map_err(|err| failed(err.to_string()))?.0
        } else {
            dest.clone()
        };
        lifecycle::wake(&webview);
        note_sent(app, label, dest.as_str());
        targets(app).navigated(label, url.clone());
        webview.navigate(url).map_err(|err| failed(err.to_string()))?;
    } else {
        let window = app.get_window(WINDOW).ok_or_else(|| failed("The Lotus window is closed.".into()))?;
        let bounds = BrowserPreviewBounds { x: lifecycle::PARKED_AT, y: lifecycle::PARKED_AT, width: SIZE.0, height: SIZE.1 };
        open_embedded_browser_preview(app, &window, Some(slot), dest.as_str(), bounds, Files::Inside(home.folder.as_deref()))
            .map_err(|err| failed(err.to_string()))?;
        targets(app).park(label);
        if let Some(webview) = app.get_webview(label) {
            lifecycle::wake(&webview);
        }
        if let Some(grantee) = super::tabs::grantee(reader) {
            agents(app).bind_unseen(label, grantee, home.name.as_deref().unwrap_or("Agent"));
        }
    }
    let _ = app.emit(PAGE_EVENT, json!({ "label": label, "slot": slot, "url": dest.to_string() }));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_bar_on_screen_loads_the_page() {
        assert!(bar_loads(true, false, false), "an empty bar makes its first page");
        assert!(bar_loads(true, true, false));
        assert!(!bar_loads(true, true, true), "hidden mode, or a popup over the page");
        assert!(!bar_loads(false, true, true), "the human closed the Preview");
        assert!(!bar_loads(false, false, false));
    }

    #[test]
    fn an_agent_has_its_own_tab_in_its_chat() {
        let reader = Reader { chat: Some("chat-1".into()), ..Reader::default() };
        let label = agent_label(&reader).unwrap();
        assert_eq!(slot_of(&label), Some("chat-1-agent"));
        assert_eq!(slot_of(&embedded_browser_preview_label(WINDOW)), None);
        assert_eq!(slot_of("canvas-browser-node-1"), None);
        assert_eq!(agent_label(&Reader { workspace: Some("w".into()), ..Reader::default() }), None);
    }

    #[test]
    fn a_local_file_opens_only_from_the_agents_folder() {
        let base = tempfile::tempdir().unwrap();
        let folder = base.path().join("project");
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("page.html"), "<p>hi</p>").unwrap();
        std::fs::write(base.path().join("secret.html"), "no").unwrap();
        let root = folder.to_str();
        let url = |path: &std::path::Path| format!("file://{}", path.display());

        assert_eq!(local_file(&url(&folder.join("page.html")), root).unwrap().scheme(), "file");
        for bad in [base.path().join("secret.html"), folder.join("../secret.html"), folder.join("missing.html")] {
            let (status, why) = local_file(&url(&bad), root).unwrap_err();
            assert_eq!(status, StatusCode::BAD_REQUEST);
            assert!(why.contains("only"), "{why}");
        }
        assert!(local_file(&url(&folder.join("page.html")), None).is_err());
    }

    #[tokio::test]
    async fn a_dead_local_server_is_named() {
        // Bound then dropped: a port nothing listens on.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let url = Url::parse(&format!("http://127.0.0.1:{port}/")).unwrap();
        let (status, why) = reachable(&url, Instant::now()).await.unwrap_err();
        assert_eq!(status, StatusCode::BAD_GATEWAY);
        assert!(why.contains(&format!("127.0.0.1:{port}")), "{why}");
    }
}
