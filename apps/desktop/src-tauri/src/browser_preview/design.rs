//! Design Mode: numbered notes the human leaves on a page, in any Lotus Browser.
//!
//! The page part is `scripts/browser/design-*.js`. Lotus asks it with [`run_design`]; it answers
//! by IPC, or by a `lotus-browser-annotation://` address where the page has no bridge, and both end
//! in [`deliver_design`]. A note is sent to the agent as the human's own words, so nothing is taken
//! from a page the human is not picking in. What a page says is still only a claim: the frontend
//! checks each field, and only a page on this machine may ask Lotus to send.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, Webview, Window};

use super::{embedded_browser_preview_slot_label, embedded_browser_preview_label, get_embedded_browser_preview, targets};
use crate::AppError;

pub const BROWSER_DESIGN_EVENT: &str = "browser-preview-design";

/// The notes of one page, as JSON. Pictures are not in it: Lotus takes those itself.
const MAX_DESIGN_BYTES: usize = 1024 * 1024;

const SCRIPT: &str = concat!(
    include_str!("../../../scripts/browser/design-describe.js"),
    "\n",
    include_str!("../../../scripts/browser/design-layer.js"),
    "\n",
    include_str!("../../../scripts/browser/design-mode.js"),
);

#[derive(Debug, Clone, Serialize)]
struct DesignMessage {
    label: String,
    /// The page is served from this machine: the human's own work, not a site.
    local: bool,
    payload: String,
}

fn design_call(command: &serde_json::Value) -> String {
    format!("{SCRIPT}\nglobalThis.__lotusDesign?.run({command});")
}

fn is_own_page(url: &tauri::Url) -> bool {
    url.scheme() == "file" || url.host_str().is_some_and(crate::browser_agent_policy::is_local_host)
}

/// Asks the page for one thing (`start`, `keep`, `open`…). `picking` turns the human's picking on
/// or off; `None` leaves it. `focus` gives the page the keyboard, for a card opened from Lotus.
pub fn run_design<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    picking: Option<bool>,
    focus: bool,
    command: &serde_json::Value,
) -> Result<(), AppError> {
    if let Some(on) = picking {
        targets(app).set_picking(&embedded_browser_preview_slot_label(window.label(), slot), on);
    }
    let Some(webview) = get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };
    if focus {
        let _ = webview.set_focus();
    }
    webview.eval(design_call(command)).map_err(|err| AppError::Other(err.to_string()))
}

/// The page's answer, by IPC.
pub fn emit_design<R: Runtime>(webview: &Webview<R>, window: &Window<R>, payload: String) -> Result<(), AppError> {
    let expected = embedded_browser_preview_label(window.label());
    let label = webview.label();
    if label != expected && !label.starts_with(&format!("{expected}--")) {
        return Err(AppError::Other("Notes are only accepted from the Lotus Browser.".to_string()));
    }
    match deliver_reply(webview.app_handle(), label, payload) {
        Some(notes) => deliver_design(webview.app_handle(), window.label(), label, notes),
        None => Ok(()),
    }
}

/// Gives a page's answer to the read that waits for it; anything else comes back. An answer that
/// is too late is dropped without an error: the page would send it again as a navigation, which
/// stops a page that is loading.
pub(super) fn deliver_reply<R: Runtime>(app: &AppHandle<R>, label: &str, payload: String) -> Option<String> {
    if !super::said::is_tool_result_payload(&payload) {
        return Some(payload);
    }
    if payload.len() > super::said::MAX_TOOL_RESULT_BYTES {
        eprintln!("[Preview] dropped an answer from {label}: too large");
        return None;
    }
    if let Some(rpc) = app.try_state::<crate::browser_page_rpc::PageRpc>() {
        if let Err(why) = rpc.deliver(label, payload) {
            eprintln!("[Preview] read reply for {label} not delivered: {why:?}");
        }
    }
    None
}

pub(super) fn deliver_design<R: Runtime>(app: &AppHandle<R>, window: &str, label: &str, payload: String) -> Result<(), AppError> {
    if payload.len() > MAX_DESIGN_BYTES {
        return Err(AppError::Other("These notes are too large.".to_string()));
    }
    if !targets(app).is_picking(label) {
        return Err(AppError::Other("Notes are only accepted while picking.".to_string()));
    }
    // ⌘Enter in a card: the human goes on in the composer. (A quote inside a note is escaped.)
    if payload.contains("\"send\":true") {
        if let Some(main) = app.get_webview(window) {
            let _ = main.set_focus();
        }
    }
    let local = app.get_webview(label).and_then(|webview| webview.url().ok()).is_some_and(|url| is_own_page(&url));
    app.emit_to(window, BROWSER_DESIGN_EVENT, DesignMessage { label: label.to_string(), local, payload })
        .map_err(|err| AppError::Other(err.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_reaches_the_page_as_data() {
        let call = design_call(&serde_json::json!({ "do": "open", "id": "\");alert(1)//" }));
        assert!(call.ends_with(r#"run({"do":"open","id":"\");alert(1)//"});"#), "{}", &call[call.len() - 80..]);
        assert!(call.contains("__lotusDescribe") && call.contains("__lotusLayer"));
    }

    #[test]
    fn only_a_page_on_this_machine_is_the_humans_own() {
        let own = |url: &str| is_own_page(&tauri::Url::parse(url).unwrap());
        assert!(own("http://localhost:3000/pricing"));
        assert!(own("http://127.0.0.1:5173/"));
        assert!(own("file:///tmp/index.html"));
        assert!(!own("https://example.com/"));
        assert!(!own("https://localhost.example.com/"));
    }

    #[tokio::test]
    async fn an_answer_to_a_read_is_not_taken_for_notes() {
        let app = tauri::test::mock_app();
        app.manage(crate::browser_page_rpc::PageRpc::default());
        let label = "lotus-browser-embed-main--chat";
        let read = app.state::<crate::browser_page_rpc::PageRpc>().call(label);
        let answer = serde_json::json!({ "action": "logs", "requestId": read.id(), "entries": [] }).to_string();
        assert_eq!(deliver_reply(app.handle(), label, answer.clone()), None);
        assert_eq!(read.reply(std::time::Duration::from_secs(1)).await, Some(answer.clone()));
        assert_eq!(deliver_reply(app.handle(), label, answer), None, "too late: dropped, not an error");
        let notes = r#"{"action":"design"}"#.to_string();
        assert_eq!(deliver_reply(app.handle(), label, notes.clone()), Some(notes));
    }

    #[test]
    fn notes_outside_picking_are_refused() {
        let app = tauri::test::mock_app();
        app.manage(crate::browser_targets::BrowserTargetRegistry::default());
        let refused = deliver_design(app.handle(), "main", "lotus-browser-embed-main--chat", "{}".into());
        assert!(refused.unwrap_err().to_string().contains("while picking"));
        let big = deliver_design(app.handle(), "main", "lotus-browser-embed-main--chat", "x".repeat(MAX_DESIGN_BYTES + 1));
        assert!(big.unwrap_err().to_string().contains("too large"));
    }
}
