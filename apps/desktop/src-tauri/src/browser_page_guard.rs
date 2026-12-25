//! Keeps a web page in a Lotus Browser (Preview, Code pane Browser, Canvas browser) away from
//! things the app grants its own UI: the microphone and camera, and the dialog plugin's
//! `alert`/`confirm`. Stays in place until the browser has a real permission prompt.
//!
//! Measured live in the release app before this guard:
//! - wry 0.54 `WryWebViewUIDelegate` answers every
//!   `webView:requestMediaCapturePermissionForOrigin:…` with Grant, so any page got a live
//!   microphone track in ~300 ms, with no prompt.
//! - tauri-plugin-dialog injects `init-iife.js` into EVERY webview. Its `confirm` is async and
//!   returns a Promise, which is truthy, so a page's `if (confirm(…))` always went ahead.

use tauri::{Runtime, Webview};

/// Undoes the dialog plugin's override. Webview init scripts run after plugin init scripts
/// (tauri `manager/webview.rs`: plugin scripts first, then the builder's own), so this wins.
/// The values are what a WKWebView does without a UI delegate answer: `alert` returns at once,
/// `confirm` is `false`. `prompt` is not touched by the plugin and already returns `null`.
// macOS answers the dialogs itself (`browser_dialog`).
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) const DIALOG_RESET_SCRIPT: &str = "(function(){try{\
window.alert=function(){};\
window.confirm=function(){return false;};\
}catch(e){}})();";

/// The user agent a Lotus Browser sends: Safari's, with this Mac's Safari version. WKWebView's
/// default stops at `(KHTML, like Gecko)`, and sites that read the browser from it (YouTube live
/// chat: "Oh no! … older version of your browser") find no browser and refuse. Safari freezes
/// the OS and WebKit parts at `10_15_7` and `605.1.15`, so only the version is read. `None`
/// (no Safari found, or not macOS) keeps WebKit's default.
pub(crate) fn safari_user_agent() -> Option<&'static str> {
    #[cfg(target_os = "macos")]
    {
        static UA: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
        UA.get_or_init(|| {
            let plist = std::fs::read_to_string("/Applications/Safari.app/Contents/Info.plist").ok()?;
            Some(safari_user_agent_for(&short_version(&plist)?))
        })
        .as_deref()
    }
    #[cfg(not(target_os = "macos"))]
    None
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn safari_user_agent_for(version: &str) -> String {
    format!(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/{version} Safari/605.1.15"
    )
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
/// `CFBundleShortVersionString` from an XML Info.plist, only when it looks like `27.0.1`.
fn short_version(plist: &str) -> Option<String> {
    let after_key = plist.split("<key>CFBundleShortVersionString</key>").nth(1)?;
    let value = after_key.trim_start().strip_prefix("<string>")?.split("</string>").next()?.trim();
    let valid = !value.is_empty()
        && value.split('.').all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()));
    valid.then(|| value.to_string())
}

/// The page's address, or `None` while it has none. Use this, never `webview.url()`, on a Lotus
/// Browser: wry's `url()` unwraps WKWebView's `URL`, which is nil until a page commits, so a
/// browser whose first page became a download (#374) aborted the whole app (measured
/// 2026-12-03: `browser_preview_agent_state` → `url_from_webview` → `Option::unwrap()`).
pub(crate) fn page_url<R: Runtime>(webview: &Webview<R>) -> Option<tauri::Url> {
    #[cfg(target_os = "macos")]
    {
        // Runs inline when called on the main thread, as `url()` itself does.
        let (tx, rx) = std::sync::mpsc::channel();
        webview
            .with_webview(move |platform| {
                use objc2::msg_send;
                use objc2::runtime::AnyObject;
                let wk = platform.inner() as *mut AnyObject;
                // SAFETY: `inner()` is the live WKWebView, and this runs on the main thread.
                let has = !wk.is_null() && {
                    let url: *mut AnyObject = unsafe { msg_send![wk, URL] };
                    !url.is_null()
                };
                let _ = tx.send(has);
            })
            .ok()?;
        if !rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false) {
            return None;
        }
    }
    webview.url().ok()
}

/// Denies microphone and camera to this webview's pages, its frames included. Other webviews
/// (the app's own UI) keep wry's answer.
pub(crate) fn deny_media_capture<R: Runtime>(webview: &Webview<R>) {
    #[cfg(target_os = "macos")]
    {
        let result = webview.with_webview(|platform| {
            macos::deny(platform.inner() as *mut objc2::runtime::AnyObject);
        });
        if let Err(err) = result {
            eprintln!("[Browser] could not deny media capture: {err}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
}

/// Forgets a closing WKWebView, so a new one at the same address is not denied by mistake.
#[cfg(target_os = "macos")]
pub(crate) fn forget(wk: *mut objc2::runtime::AnyObject) {
    macos::forget(wk);
}

#[cfg(target_os = "macos")]
mod macos {
    use block2::Block;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::{ffi, msg_send, sel};
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};

    /// `WKPermissionDecision` (NSInteger): Prompt = 0, Grant = 1, Deny = 2.
    const DENY: isize = 2;

    type RequestImp = unsafe extern "C-unwind" fn(
        *mut AnyObject,
        Sel,
        *mut AnyObject,
        *mut AnyObject,
        *mut AnyObject,
        isize,
        *mut Block<dyn Fn(isize)>,
    );

    /// WKWebView addresses whose pages get Deny.
    fn denied() -> &'static Mutex<HashSet<usize>> {
        static DENIED: OnceLock<Mutex<HashSet<usize>>> = OnceLock::new();
        DENIED.get_or_init(Default::default)
    }

    /// wry's own method, kept so every other webview gets exactly its answer.
    static ORIGINAL: OnceLock<Option<Imp>> = OnceLock::new();

    unsafe extern "C-unwind" fn request_media_capture(
        this: *mut AnyObject,
        cmd: Sel,
        webview: *mut AnyObject,
        origin: *mut AnyObject,
        frame: *mut AnyObject,
        kind: isize,
        handler: *mut Block<dyn Fn(isize)>,
    ) {
        // A Preview or Code pane browser asks the human (#374); the Canvas browser stays denied.
        // SAFETY: the arguments are WebKit's own, on the main thread.
        if unsafe { crate::browser_dialog::ask_media(webview, origin, kind, handler) } {
            return;
        }
        let deny = denied()
            .lock()
            .map(|set| set.contains(&(webview as usize)))
            .unwrap_or(true);
        match ORIGINAL.get().copied().flatten() {
            Some(original) if !deny => {
                // SAFETY: `original` is the IMP this selector had, with this exact signature.
                let original: RequestImp = unsafe { std::mem::transmute(original) };
                unsafe { original(this, cmd, webview, origin, frame, kind, handler) }
            }
            _ => {
                if let Some(handler) = unsafe { handler.as_ref() } {
                    handler.call((DENY,));
                }
            }
        }
    }

    pub(super) fn deny(wk: *mut AnyObject) {
        if wk.is_null() {
            return;
        }
        if let Ok(mut set) = denied().lock() {
            set.insert(wk as usize);
        }
        // SAFETY: `wk` is the live WKWebView, and this runs on the main thread.
        let delegate: *mut AnyObject = unsafe { msg_send![wk, UIDelegate] };
        if delegate.is_null() {
            return;
        }
        ORIGINAL.get_or_init(|| {
            // Swapped once, on wry's delegate class. The method checks the webview, so the app's
            // own UI still gets wry's answer.
            let selector =
                sel!(webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:);
            unsafe {
                let class = ffi::object_getClass(delegate) as *mut AnyClass;
                let ours: RequestImp = request_media_capture;
                ffi::class_replaceMethod(
                    class,
                    selector,
                    std::mem::transmute::<RequestImp, Imp>(ours),
                    c"v@:@@@q@?".as_ptr(),
                )
            }
        });
    }

    pub(super) fn forget(wk: *mut AnyObject) {
        if let Ok(mut set) = denied().lock() {
            set.remove(&(wk as usize));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_safari_version_from_the_plist() {
        let plist = "<dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>27.0.1</string>\n</dict>";
        assert_eq!(short_version(plist).as_deref(), Some("27.0.1"));
    }

    #[test]
    fn refuses_a_version_that_is_not_numbers() {
        let plist = "<key>CFBundleShortVersionString</key><string>27) Evil/1</string>";
        assert_eq!(short_version(plist), None);
        assert_eq!(short_version("<key>Other</key><string>1.0</string>"), None);
    }

    #[test]
    fn the_user_agent_matches_safari() {
        assert_eq!(
            safari_user_agent_for("27.0.1"),
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0.1 Safari/605.1.15"
        );
    }
}
