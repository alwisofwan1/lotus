//! The Web Inspector of a page, in a window of its own.

use tauri::{AppHandle, Runtime, Webview, Window};

use super::{get_embedded_browser_preview, AppError};

/// Opens the Web Inspector on the page in this slot (⌥⌘I, #373). Only pages are inspectable in a
/// release build: Lotus's own windows turn it off (`tauri.conf.json`, `create_app_window`).
pub fn inspect_embedded_browser_preview<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>) -> Result<(), AppError> {
    let webview = get_embedded_browser_preview(app, window, slot).ok_or_else(|| AppError::Other("No page is open to inspect".into()))?;
    open_page_inspector(&webview);
    Ok(())
}

/// The inspector in a window of its own. Docked, WebKit squeezes it in beside the page inside
/// the page's own frame, which Lotus places by hand, so the page spilled over the Lotus UI.
pub(super) fn open_page_inspector<R: Runtime>(webview: &Webview<R>) {
    #[cfg(target_os = "macos")]
    {
        // Docking resizes the page to the whole window, and detaching leaves it so (measured:
        // 333,99 1044×717 became 0,99 1400×801, still so at 300 ms): Lotus's place is put back.
        let place = webview.bounds().ok();
        with_page_inspector(webview, |inspector| inspector_call(inspector, InspectorCall::Show));
        // `detach` right after `show` is ignored while the inspector's own page loads (measured:
        // still one window), and honoured once it has: asked again a little later.
        for delay_ms in [0u64, 300, 1000] {
            let page = webview.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(delay_ms));
                with_page_inspector(&page, |inspector| inspector_call(inspector, InspectorCall::Detach));
                if let Some(place) = place {
                    let _ = page.set_bounds(place);
                }
            });
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        // WebView2 opens DevTools in a window of its own already.
        webview.open_devtools();
    }
}

/// Runs `f` on the page's `_WKInspector` (WebKit SPI, the object wry's `open_devtools` shows), on
/// the main thread.
#[cfg(target_os = "macos")]
fn with_page_inspector<R: Runtime>(webview: &Webview<R>, f: impl FnOnce(&objc2::runtime::AnyObject) + Send + 'static) {
    let result = webview.with_webview(move |platform| {
        use objc2::{msg_send, rc::Retained, runtime::AnyObject};
        // SAFETY: on macOS `inner()` is the live WKWebView owned by this webview, and
        // `with_webview` runs this on the main thread.
        unsafe {
            let Some(wk) = (platform.inner() as *mut AnyObject).as_ref() else { return };
            let inspector: Option<Retained<AnyObject>> = msg_send![wk, _inspector];
            if let Some(inspector) = inspector {
                f(&inspector);
            }
        }
    });
    if let Err(err) = result {
        eprintln!("[Preview] could not reach the inspector: {err}");
    }
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy)]
enum InspectorCall {
    Show,
    Detach,
}

/// Sends `show` or `detach`, only if the inspector knows it: an unknown selector aborts the
/// whole app.
#[cfg(target_os = "macos")]
fn inspector_call(inspector: &objc2::runtime::AnyObject, call: InspectorCall) {
    use objc2::{msg_send, sel};
    let name = match call {
        InspectorCall::Show => sel!(show),
        InspectorCall::Detach => sel!(detach),
    };
    // SAFETY: `respondsToSelector:` is asked first; both take and return nothing.
    unsafe {
        let known: bool = msg_send![inspector, respondsToSelector: name];
        if !known {
            return;
        }
        match call {
            InspectorCall::Show => {
                let () = msg_send![inspector, show];
            }
            InspectorCall::Detach => {
                let () = msg_send![inspector, detach];
            }
        }
    }
}
