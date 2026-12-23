use std::time::Duration;

use tauri::Manager;

use super::*;
use crate::browser_agent::BrowserAgents;
use crate::browser_page_rpc::PageRpc;
use crate::browser_preview::BrowserPreviewBounds;
use crate::browser_targets::{Grantee, Owner};
use crate::canvas_browser_local_files::LocalFileServeStore;

fn app_with_registries() -> tauri::App<tauri::test::MockRuntime> {
    let app = tauri::test::mock_app();
    app.manage(BrowserTargetRegistry::default());
    app.manage(BrowserAgents::default());
    app.manage(PageRpc::default());
    app.manage(LocalFileServeStore::default());
    app
}

fn bounds() -> BrowserPreviewBounds {
    BrowserPreviewBounds { x: 0.0, y: 0.0, width: 640.0, height: 480.0 }
}

/// A Preview's close forgot the agent reads still waiting on it, so each ran out its whole
/// budget; and it kept the agent's grant for the next page at the same slot.
#[tokio::test]
async fn closing_a_preview_forgets_everything_kept_for_it() {
    let app = app_with_registries();
    let label = "lotus-browser-embed-main-chat";
    app.state::<BrowserTargetRegistry>().opened(label, Owner::Preview, bounds(), "https://example.com".parse().unwrap());
    app.state::<BrowserAgents>().bind(label, Some((Grantee::Chat("c1".into()), "Claude".into())));
    app.state::<BrowserAgents>().unmount(label, true);
    let token = app.state::<LocalFileServeStore>().register(label, std::env::temp_dir());
    let read = app.state::<PageRpc>().call(label);

    close(app.handle(), &Closing::Preview { label }, None).unwrap();

    assert!(app.state::<BrowserTargetRegistry>().owner(label).is_none());
    assert!(app.state::<BrowserAgents>().bound(label).is_none());
    assert!(app.state::<LocalFileServeStore>().root_for(&token).is_none());
    // Ends now, not after the read's 60 s budget.
    assert_eq!(tokio::time::timeout(Duration::from_secs(1), read.reply(Duration::from_secs(60))).await, Ok(None));
}

#[tokio::test]
async fn closing_a_canvas_browser_forgets_by_its_label_and_its_terminal_id() {
    let app = app_with_registries();
    let (label, terminal_id) = ("canvas-browser-node-1", "node-1");
    app.state::<BrowserTargetRegistry>().opened(label, Owner::Preview, bounds(), "https://example.com".parse().unwrap());
    let token = app.state::<LocalFileServeStore>().register(terminal_id, std::env::temp_dir());
    let read = app.state::<PageRpc>().call(terminal_id);

    close(app.handle(), &Closing::Canvas { label, terminal_id }, None).unwrap();

    assert!(app.state::<BrowserTargetRegistry>().owner(label).is_none());
    assert!(app.state::<LocalFileServeStore>().root_for(&token).is_none());
    assert_eq!(tokio::time::timeout(Duration::from_secs(1), read.reply(Duration::from_secs(60))).await, Ok(None));
}

/// A Canvas browser has no one to ask, so a page never waits there. The window asks the person
/// in a macOS sheet (#407), so WebKit must reach Lotus: the page's own functions are left alone.
#[test]
fn only_a_browser_with_someone_to_ask_lets_a_page_wait_on_a_dialog() {
    assert_eq!(dialog_script(Kind::Canvas), crate::browser_page_guard::DIALOG_RESET_SCRIPT);
    assert_eq!(dialog_script(Kind::Preview), crate::browser_dialog::PLUGIN_DIALOG_FALLBACK_SCRIPT);
    #[cfg(target_os = "macos")]
    assert_eq!(dialog_script(Kind::Window), crate::browser_dialog::PLUGIN_DIALOG_FALLBACK_SCRIPT);
    #[cfg(not(target_os = "macos"))]
    assert_eq!(dialog_script(Kind::Window), crate::browser_page_guard::DIALOG_RESET_SCRIPT);
}

/// Every place that makes a page webview hands it to `guard`: the standalone window once had none
/// of the guards, so any page it showed got the microphone with no prompt.
#[test]
fn every_page_webview_is_guarded() {
    for (file, source) in [
        ("browser_preview.rs", include_str!("../../browser_preview.rs")),
        ("canvas_browser.rs", include_str!("../../canvas_browser.rs")),
    ] {
        let made = source.matches(".add_child(").count() + source.matches("WebviewWindowBuilder::new(").count();
        let guarded = source.matches("lifecycle::guard(").count();
        assert_eq!(made, guarded, "{file}: {made} webviews made, {guarded} guarded");
    }
}

/// A parked page is asleep until an agent uses it, and sleeps again once that use is old.
#[test]
fn a_parked_browser_is_awake_only_while_an_agent_uses_it() {
    let targets = BrowserTargetRegistry::default();
    targets.opened("a", Owner::Preview, bounds(), "https://example.com".parse().unwrap());
    assert!(!targets.wake("a"), "on screen: nothing to wake");
    targets.park("a");
    assert!(targets.wake("a"));
    assert!(!targets.wake("a"), "awake already");
    assert_eq!(targets.may_sleep("a", Duration::from_secs(60)), Some(false));
    assert_eq!(targets.may_sleep("a", Duration::ZERO), Some(true));
    assert!(targets.wake("a"), "asleep again");
    targets.unpark("a");
    assert_eq!(targets.may_sleep("a", Duration::ZERO), None, "the human sees it now");
}
