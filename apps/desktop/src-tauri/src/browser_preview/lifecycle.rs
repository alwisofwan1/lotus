//! The life of every Lotus Browser webview — Preview, Code pane Browser, Canvas Browser Node and
//! the standalone Lotus Browser window — in one place: the guards a page gets when it is made,
//! parking it off-window, and closing it with everything kept for it.
//!
//! Each owner builds its own webview (their navigation handlers really differ), then hands it
//! here. The rules every owner used to have to remember live here instead: a page never gets the
//! microphone, camera or the dialog plugin's `confirm`; a hidden page leaves the window (it would
//! still take file drags) and pauses its media; a closed page ends its WebContent process and
//! leaves no grant, pending read or served folder behind. Before this the standalone window had
//! none of the guards (seen 2026-12-14), and each close forgot a different registry.

use std::time::Duration;

use tauri::{AppHandle, LogicalPosition, Manager, Runtime, Webview};

use crate::browser_targets::BrowserTargetRegistry;
use crate::AppError;

/// Where a hidden browser waits: far outside any window, at its real size.
pub(crate) const PARKED_AT: f64 = -100_000.0;

/// Which kind of Lotus Browser a webview is, for the guards it gets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    /// Beside a Chat or in a Code pane: dialogs, popups and downloads reach its bar.
    Preview,
    /// An agent's browser on a Canvas: no bar, so dialogs are answered at once.
    Canvas,
    /// The standalone window a link opens when no browser is near: no bar, so a page asks in a
    /// macOS sheet on the window.
    Window,
}

/// The page script that answers `alert`/`confirm` for this kind. Preview asks its bar; the
/// others have none, so `alert` returns at once and `confirm` is `false` (a page left waiting on
/// a bar nobody sees would hang).
pub(crate) fn dialog_script(kind: Kind) -> &'static str {
    match kind {
        Kind::Preview => crate::browser_dialog::PLUGIN_DIALOG_FALLBACK_SCRIPT,
        // The window asks in a macOS sheet (#407); elsewhere it has no one to ask.
        #[cfg(target_os = "macos")]
        Kind::Window => crate::browser_dialog::PLUGIN_DIALOG_FALLBACK_SCRIPT,
        #[cfg(not(target_os = "macos"))]
        Kind::Window => crate::browser_page_guard::DIALOG_RESET_SCRIPT,
        Kind::Canvas => crate::browser_page_guard::DIALOG_RESET_SCRIPT,
    }
}

/// What every page browser gets once its webview exists. The microphone and camera are always
/// denied: wry grants them to any page, with no prompt.
pub(crate) fn guard<R: Runtime>(webview: &Webview<R>, kind: Kind) {
    keyboard::opened(webview);
    crate::browser_page_guard::deny_media_capture(webview);
    match kind {
        Kind::Preview => {
            crate::browser_download::save_attachments(webview);
            crate::browser_popup::watch(webview);
            crate::browser_dialog::watch(webview);
        }
        // A link or `window.open` opens in the same window; a download still lands in Downloads.
        Kind::Window => {
            crate::browser_download::save_attachments(webview);
            crate::browser_popup::watch(webview);
            crate::browser_dialog::ask_in_window(webview);
        }
        Kind::Canvas => {}
    }
}

/// Hides a browser off-window, kept loaded, its media paused (a video would play on, unseen).
pub(crate) fn park<R: Runtime>(webview: &Webview<R>) -> Result<(), AppError> {
    if let Some(targets) = webview.app_handle().try_state::<BrowserTargetRegistry>() {
        targets.park(webview.label());
    }
    pause_all_media(webview);
    keyboard::park(webview);
    hide_off_window(webview)
}

/// How long a parked browser stays awake after an agent last used it.
const AWAKE_FOR: Duration = Duration::from_secs(120);

/// Lets a parked browser run at full speed while an agent uses it, still off-window. A hidden
/// WKWebView gets no animation frames and about one timer tick every second or two; one that is
/// only off-window runs like a page on screen (measured on macOS 27: 936 frames in 15 s against
/// 1). It sleeps again [`AWAKE_FOR`] after the last use. A browser on screen only gets the
/// keyboard guard ([`keyboard`]).
pub(crate) fn wake<R: Runtime>(webview: &Webview<R>) {
    keyboard::hold(webview.app_handle(), webview.label());
    let Some(targets) = webview.app_handle().try_state::<BrowserTargetRegistry>() else { return };
    if !targets.wake(webview.label()) {
        return;
    }
    // Off-window first: shown where it was, it would cover what the human sees now.
    let parked = tauri::Position::Logical(LogicalPosition::new(PARKED_AT, PARKED_AT));
    if let Err(err) = webview.set_position(parked).and_then(|()| webview.show()) {
        eprintln!("[Preview] could not wake a parked browser: {err}");
        return;
    }
    let (app, label) = (webview.app_handle().clone(), webview.label().to_string());
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(AWAKE_FOR / 4).await;
            match app.state::<BrowserTargetRegistry>().may_sleep(&label, AWAKE_FOR) {
                Some(false) => {}
                Some(true) => {
                    if let Some(webview) = app.get_webview(&label) {
                        pause_all_media(&webview);
                        let _ = hide_off_window(&webview);
                    }
                    return;
                }
                None => return,
            }
        }
    });
}

/// A browser that is closing, and the key its owner keeps its state under.
pub(crate) enum Closing<'a> {
    /// A Preview or Code pane Browser: everything is keyed by its webview label.
    Preview { label: &'a str },
    /// A Canvas Browser Node: the registry knows its label, the rest its terminal id.
    Canvas { label: &'a str, terminal_id: &'a str },
}

/// Forgets everything shared kept for a closing browser: its registry entry and read grant, its
/// served folder, the agent reads still waiting on it (they end now, not at their deadline) and
/// an agent's grant and questions. An owner clears its own stores besides.
pub(crate) fn forget<R: Runtime>(app: &AppHandle<R>, closing: &Closing<'_>) {
    let (label, key) = match closing {
        Closing::Preview { label } => (*label, *label),
        Closing::Canvas { label, terminal_id } => (*label, *terminal_id),
    };
    if let Some(targets) = app.try_state::<BrowserTargetRegistry>() {
        targets.remove(label);
    }
    if let Some(files) = app.try_state::<crate::canvas_browser_local_files::LocalFileServeStore>() {
        files.remove(key);
    }
    if let Some(rpc) = app.try_state::<crate::browser_page_rpc::PageRpc>() {
        rpc.forget_target(key);
    }
    crate::browser_agent::closed(app, label);
    keyboard::closed(label);
}

/// [`forget`], then the page and its webview, when there still is one.
pub(crate) fn close<R: Runtime>(app: &AppHandle<R>, closing: &Closing<'_>, webview: Option<Webview<R>>) -> Result<(), AppError> {
    forget(app, closing);
    match webview {
        Some(webview) => close_webview(&webview),
        None => Ok(()),
    }
}

/// Closes a child webview AND its page. wry 0.54 (`impl Drop for InnerWebView`, macOS) removes the
/// WKWebView from the window and then `retain()`s it, so a plain `close()` leaves the page loaded
/// for good: a closed YouTube Preview kept its WebContent process at ~860 MB, with no
/// `WebPageProxy::close` in the unified log. Closing the page first ends that process.
pub(crate) fn close_webview<R: Runtime>(webview: &Webview<R>) -> Result<(), AppError> {
    #[cfg(target_os = "macos")]
    {
        // Queued on the main thread ahead of the close below, so it runs first.
        let result = webview.with_webview(|platform| {
            use objc2::runtime::AnyObject;
            use objc2::{msg_send, sel};
            let wk = platform.inner() as *mut AnyObject;
            if wk.is_null() {
                return;
            }
            crate::browser_page_guard::forget(wk);
            crate::browser_download::forget(wk);
            crate::browser_popup::forget(wk);
            crate::browser_dialog::forget(wk);
            // SAFETY: `inner()` is the live WKWebView, and this runs on the main thread.
            unsafe {
                let _: () = msg_send![wk, stopLoading];
                // `_close` is WebKit SPI (WKWebViewPrivate): it closes the page, and WebKit ends
                // a process left without pages. Checked first so a WebKit without it is
                // only left with a blank page, not a crash.
                let can_close: bool = msg_send![wk, respondsToSelector: sel!(_close)];
                if can_close {
                    let _: () = msg_send![wk, _close];
                } else {
                    let blank = objc2_foundation::NSString::from_str("");
                    let _: *mut AnyObject = msg_send![wk, loadHTMLString: &*blank, baseURL: std::ptr::null::<AnyObject>()];
                }
            }
        });
        if let Err(err) = result {
            eprintln!("[Preview] could not close the page before the browser: {err}");
        }
    }
    webview.close().map_err(|err| AppError::Other(err.to_string()))
}

/// Pauses every video and audio in the page, cross-origin frames included. The user can play it
/// again after coming back; nothing resumes on its own.
pub(crate) fn pause_all_media<R: Runtime>(webview: &Webview<R>) {
    #[cfg(target_os = "macos")]
    {
        let result = webview.with_webview(|platform| {
            use objc2_web_kit::WKWebView;
            // SAFETY: on macOS `inner()` is the live WKWebView owned by this webview, and
            // `with_webview` runs this on the main thread.
            let wk_ptr = platform.inner() as *mut WKWebView;
            if let Some(wk) = unsafe { wk_ptr.as_ref() } {
                unsafe { wk.pauseAllMediaPlaybackWithCompletionHandler(None) };
            }
        });
        if let Err(err) = result {
            eprintln!("[Preview] could not pause media: {err}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Same-origin frames only; WebView2 has no pause-all call.
        let _ = webview.eval(
            "document.querySelectorAll('video,audio').forEach(function(m){try{m.pause()}catch(e){}})",
        );
    }
}

/// Hides a browser and moves it out of the window, keeping its size. A hidden WKWebView still
/// takes file drags (see `browser_targets::Target`), and keeping the size spares the page a
/// relayout at 1 px wide and back. Shown again by setting its bounds and `show()`.
pub(crate) fn hide_off_window<R: Runtime>(webview: &Webview<R>) -> Result<(), AppError> {
    webview.hide().map_err(|err| AppError::Other(err.to_string()))?;
    webview
        .set_position(tauri::Position::Logical(LogicalPosition::new(PARKED_AT, PARKED_AT)))
        .map_err(|err| AppError::Other(err.to_string()))
}

pub(crate) mod keyboard;

#[cfg(test)]
mod tests;
