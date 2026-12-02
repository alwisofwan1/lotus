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
pub(crate) const DIALOG_RESET_SCRIPT: &str = "(function(){try{\
window.alert=function(){};\
window.confirm=function(){return false;};\
}catch(e){}})();";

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
