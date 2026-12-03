//! Popups from a Preview or Code pane browser (Lotus Task #374). Without an answer WebKit dropped
//! every new window, so a `target="_blank"` link or a `window.open(url)` did nothing at all. Now:
//!
//! - a link or a plain `window.open(url)` opens in the same browser, as one browser with no tabs;
//! - a sized `window.open(url, name, "width=…")`, the way sign-in pages ("Sign in with …") open,
//!   gets a small window of its own. Such a page talks back through `window.opener` and closes
//!   itself, which a page in the same browser cannot do. Chrome makes the same split (a sized open
//!   is a popup window, anything else a tab).
//!
//! wry is not asked: once a new-window handler is set, wry unwraps the window's screen before the
//! handler runs, and its own popup window ignores the page's `window.close()`.

/// Where a new window from a page goes.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, PartialEq, Eq)]
enum Place {
    /// Load it in the browser that asked.
    ThisBrowser,
    /// A small window of its own, which keeps `window.opener`.
    OwnWindow,
    /// Nowhere (a `mailto:` or other address a browser cannot show).
    Nowhere,
}

/// `url` is the new window's address (empty or `about:blank` when the page fills it in later);
/// `sized` is true when the page asked for a width or a height.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn place(url: &str, sized: bool) -> Place {
    if sized {
        return Place::OwnWindow;
    }
    let scheme = url.split(':').next().unwrap_or("").to_ascii_lowercase();
    match scheme.as_str() {
        "http" | "https" | "file" => Place::ThisBrowser,
        // `window.open()` and then `w.location = …`: the page holds the window, so it must exist.
        "" | "about" => Place::OwnWindow,
        _ => Place::Nowhere,
    }
}

/// Answers new windows for this browser from now on.
pub fn watch<R: tauri::Runtime>(webview: &tauri::Webview<R>) {
    #[cfg(target_os = "macos")]
    {
        let result = webview.with_webview(|platform| {
            macos::watch(platform.inner() as *mut objc2::runtime::AnyObject);
        });
        if let Err(err) = result {
            eprintln!("[Browser] could not watch for popups: {err}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
}

/// Forgets a closing WKWebView and closes the popups it opened. Main thread only.
#[cfg(target_os = "macos")]
pub(crate) fn forget(wk: *mut objc2::runtime::AnyObject) {
    macos::forget(wk);
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, NSObject, Sel};
    use objc2::{define_class, ffi, msg_send, sel, AllocAnyThread};
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use std::cell::RefCell;
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};

    use super::Place;

    /// A popup window's size when the page gave none.
    const DEFAULT_SIZE: (f64, f64) = (500.0, 640.0);

    type CreateImp = unsafe extern "C-unwind" fn(
        *mut AnyObject,
        Sel,
        *mut AnyObject,
        *mut AnyObject,
        *mut AnyObject,
        *mut AnyObject,
    ) -> *mut AnyObject;

    fn watched() -> &'static Mutex<HashSet<usize>> {
        static WATCHED: OnceLock<Mutex<HashSet<usize>>> = OnceLock::new();
        WATCHED.get_or_init(Default::default)
    }

    static ORIGINAL: OnceLock<Option<Imp>> = OnceLock::new();

    /// One popup window: the browser that opened it, the window, its page.
    struct Popup {
        opener: usize,
        window: Retained<AnyObject>,
        page: Retained<AnyObject>,
    }

    thread_local! {
        /// Open popups. Main thread only, as every AppKit call here.
        static POPUPS: RefCell<Vec<Popup>> = const { RefCell::new(Vec::new()) };
        static DELEGATE: Retained<PopupDelegate> = PopupDelegate::make();
    }

    define_class!(
        /// The popup's page and window delegate: the page's `window.close()` closes the window,
        /// and a closed window lets go of its page.
        #[unsafe(super(NSObject))]
        #[name = "LotusBrowserPopupDelegate"]
        struct PopupDelegate;

        impl PopupDelegate {
            #[unsafe(method(webViewDidClose:))]
            fn web_view_did_close(&self, page: *mut AnyObject) {
                let window = POPUPS.with(|p| {
                    p.borrow().iter().find(|x| std::ptr::eq(Retained::as_ptr(&x.page), page)).map(|x| x.window.clone())
                });
                if let Some(window) = window {
                    // SAFETY: a live NSWindow, on the main thread.
                    unsafe {
                        let _: () = msg_send![&*window, close];
                    }
                }
            }

            #[unsafe(method(windowWillClose:))]
            fn window_will_close(&self, note: *mut AnyObject) {
                // SAFETY: an NSNotification, on the main thread.
                let window: *mut AnyObject = unsafe { msg_send![note, object] };
                let gone = POPUPS.with(|p| {
                    let mut p = p.borrow_mut();
                    let at = p.iter().position(|x| std::ptr::eq(Retained::as_ptr(&x.window), window))?;
                    Some(p.remove(at))
                });
                if let Some(popup) = gone {
                    unsafe { release_later(popup) };
                }
            }
        }
    );

    impl PopupDelegate {
        fn make() -> Retained<Self> {
            unsafe { msg_send![Self::alloc(), init] }
        }
    }

    /// Ends a popup's page and lets the window go after the current event, not inside its own
    /// close.
    unsafe fn release_later(popup: Popup) {
        let page = Retained::as_ptr(&popup.page) as *mut AnyObject;
        unsafe {
            let _: () = msg_send![page, setUIDelegate: std::ptr::null_mut::<AnyObject>()];
            let _: () = msg_send![page, stopLoading];
            // `_close` is WebKit SPI: it closes the page, so its process can end (see
            // `browser_preview::close_webview`).
            let close = sel!(_close);
            let can: Bool = msg_send![page, respondsToSelector: close];
            if can.as_bool() {
                let _: () = msg_send![page, performSelector: close];
            }
            let window = Retained::as_ptr(&popup.window) as *mut AnyObject;
            let _: () = msg_send![window, setDelegate: std::ptr::null_mut::<AnyObject>()];
        }
        let _ = Retained::autorelease_ptr(popup.window);
        let _ = Retained::autorelease_ptr(popup.page);
    }

    unsafe fn text(value: *mut AnyObject) -> String {
        unsafe { (value as *mut NSString).as_ref() }.map(|s| s.to_string()).unwrap_or_default()
    }

    /// The new window's address, as text.
    unsafe fn address(action: *mut AnyObject) -> String {
        unsafe {
            let request: *mut AnyObject = msg_send![action, request];
            if request.is_null() {
                return String::new();
            }
            let url: *mut AnyObject = msg_send![request, URL];
            if url.is_null() {
                return String::new();
            }
            text(msg_send![url, absoluteString])
        }
    }

    /// The width and height the page asked for (`WKWindowFeatures`, NSNumber or nil each).
    unsafe fn asked_size(features: *mut AnyObject) -> (Option<f64>, Option<f64>) {
        if features.is_null() {
            return (None, None);
        }
        let read = |value: *mut AnyObject| -> Option<f64> { (!value.is_null()).then(|| unsafe { msg_send![value, doubleValue] }) };
        unsafe { (read(msg_send![features, width]), read(msg_send![features, height])) }
    }

    unsafe extern "C-unwind" fn create(
        this: *mut AnyObject,
        cmd: Sel,
        webview: *mut AnyObject,
        configuration: *mut AnyObject,
        action: *mut AnyObject,
        features: *mut AnyObject,
    ) -> *mut AnyObject {
        let ours = watched().lock().map(|set| set.contains(&(webview as usize))).unwrap_or(false);
        if !ours {
            return match ORIGINAL.get().copied().flatten() {
                Some(original) => {
                    // SAFETY: `original` is the IMP this selector had, with this exact signature.
                    let original: CreateImp = unsafe { std::mem::transmute(original) };
                    unsafe { original(this, cmd, webview, configuration, action, features) }
                }
                None => std::ptr::null_mut(),
            };
        }
        let (width, height) = unsafe { asked_size(features) };
        let url = unsafe { address(action) };
        match super::place(&url, width.is_some() || height.is_some()) {
            Place::ThisBrowser => {
                // The whole request (a form's POST body, its referrer), loaded after WebKit has
                // its answer; the browser's own navigation checks still run.
                unsafe {
                    let request: *mut AnyObject = msg_send![action, request];
                    let _: () = msg_send![webview, performSelector: sel!(loadRequest:), withObject: request, afterDelay: 0.0f64];
                }
                std::ptr::null_mut()
            }
            Place::OwnWindow => unsafe { open_window(webview, configuration, width, height) },
            Place::Nowhere => std::ptr::null_mut(),
        }
    }

    /// A small window over the app's window with a page on `configuration`, which WebKit
    /// requires so the page keeps `window.opener`.
    unsafe fn open_window(opener: *mut AnyObject, configuration: *mut AnyObject, width: Option<f64>, height: Option<f64>) -> *mut AnyObject {
        let (Some(window_class), Some(page_class)) = (AnyClass::get(c"NSWindow"), AnyClass::get(c"WKWebView")) else {
            return std::ptr::null_mut();
        };
        let size = NSSize::new(
            width.unwrap_or(DEFAULT_SIZE.0).clamp(200.0, 1600.0),
            height.unwrap_or(DEFAULT_SIZE.1).clamp(200.0, 1200.0),
        );
        unsafe {
            // Centred over the app's window; the screen's middle when it has none.
            let parent: *mut AnyObject = msg_send![opener, window];
            let origin = if parent.is_null() {
                NSPoint::new(200.0, 200.0)
            } else {
                let frame: NSRect = msg_send![parent, frame];
                NSPoint::new(
                    frame.origin.x + (frame.size.width - size.width) / 2.0,
                    frame.origin.y + (frame.size.height - size.height) / 2.0,
                )
            };
            let rect = NSRect::new(origin, size);
            // Titled | Closable | Miniaturizable | Resizable.
            let style: usize = 1 | 2 | 4 | 8;
            let window: *mut AnyObject = msg_send![window_class, alloc];
            let window: *mut AnyObject = msg_send![window, initWithContentRect: rect, styleMask: style, backing: 2usize, defer: false];
            let Some(window) = Retained::from_raw(window) else {
                return std::ptr::null_mut();
            };
            // The popup is a plain WKWebView, not wry's: it must never reach wry's code.
            guard_scheme_handlers(opener);
            // No Lotus page scripts or message handlers: they talk to the app over `ipc://`, and
            // a sign-in page has no business with the app.
            if let Some(controller_class) = AnyClass::get(c"WKUserContentController") {
                let controller: *mut AnyObject = msg_send![controller_class, new];
                if let Some(controller) = Retained::from_raw(controller) {
                    let _: () = msg_send![configuration, setUserContentController: &*controller];
                }
            }
            let page: *mut AnyObject = msg_send![page_class, alloc];
            let page: *mut AnyObject = msg_send![page, initWithFrame: rect, configuration: configuration];
            let Some(page) = Retained::from_raw(page) else {
                return std::ptr::null_mut();
            };
            let _: () = msg_send![&*window, setReleasedWhenClosed: false];
            let _: () = msg_send![&*window, setContentView: &*page];
            DELEGATE.with(|delegate| {
                let delegate = Retained::as_ptr(delegate) as *mut AnyObject;
                let _: () = msg_send![&*window, setDelegate: delegate];
                let _: () = msg_send![&*page, setUIDelegate: delegate];
            });
            let _: () = msg_send![&*window, makeKeyAndOrderFront: std::ptr::null_mut::<AnyObject>()];
            let returned = Retained::as_ptr(&page) as *mut AnyObject;
            POPUPS.with(|p| p.borrow_mut().push(Popup { opener: opener as usize, window, page }));
            // +0: WebKit retains what it keeps; the list above holds it until the window closes.
            returned
        }
    }

    type TaskImp = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject);

    /// wry's view class (`WryWebView`), read from a browser it made.
    static WRY_VIEW: OnceLock<usize> = OnceLock::new();

    /// wry's own start and stop methods, by handler class.
    fn task_originals() -> &'static Mutex<std::collections::HashMap<usize, (Imp, Imp)>> {
        static ORIGINALS: OnceLock<Mutex<std::collections::HashMap<usize, (Imp, Imp)>>> = OnceLock::new();
        ORIGINALS.get_or_init(Default::default)
    }

    /// True when `view` is one wry made, whose state wry's handlers read.
    unsafe fn is_wry_view(view: *mut AnyObject) -> bool {
        let Some(&class) = WRY_VIEW.get() else { return false };
        !view.is_null() && unsafe { msg_send![view, isKindOfClass: class as *const AnyClass] }
    }

    unsafe extern "C-unwind" fn start_task(this: *mut AnyObject, cmd: Sel, view: *mut AnyObject, task: *mut AnyObject) {
        let class = unsafe { ffi::object_getClass(this) } as usize;
        let original = task_originals().lock().ok().and_then(|m| m.get(&class).map(|x| x.0));
        match original {
            Some(original) if unsafe { is_wry_view(view) } => {
                // SAFETY: wry's IMP for this selector, with this exact signature.
                let original: TaskImp = unsafe { std::mem::transmute(original) };
                unsafe { original(this, cmd, view, task) }
            }
            _ => unsafe {
                // A popup's request for an app-only address: refused as an unsupported URL.
                let Some(error_class) = AnyClass::get(c"NSError") else { return };
                let domain = NSString::from_str("NSURLErrorDomain");
                let error: *mut AnyObject = msg_send![error_class, errorWithDomain: &*domain, code: -1002isize, userInfo: std::ptr::null_mut::<AnyObject>()];
                let _: () = msg_send![task, didFailWithError: error];
            },
        }
    }

    unsafe extern "C-unwind" fn stop_task(this: *mut AnyObject, cmd: Sel, view: *mut AnyObject, task: *mut AnyObject) {
        let class = unsafe { ffi::object_getClass(this) } as usize;
        let original = task_originals().lock().ok().and_then(|m| m.get(&class).map(|x| x.1));
        if let Some(original) = original {
            if unsafe { is_wry_view(view) } {
                // SAFETY: wry's IMP for this selector, with this exact signature.
                let original: TaskImp = unsafe { std::mem::transmute(original) };
                unsafe { original(this, cmd, view, task) }
            }
        }
    }

    /// wry's handlers for `ipc://`, `tauri://`, `asset://` and plugin schemes treat every view as
    /// wry's own and read its state: a request from a popup aborted the app (2026-12-03,
    /// `url_scheme_handler.rs` `start_task` → "tried to access uninitialized instance variable").
    /// The configuration a popup must use carries those handlers, so each handler class is
    /// changed once to refuse a view wry did not make. wry names them `<scheme>URLSchemeHandler_<id>`.
    unsafe fn guard_scheme_handlers(opener: *mut AnyObject) {
        let _ = WRY_VIEW.get_or_init(|| unsafe { ffi::object_getClass(opener) } as usize);
        let start = sel!(webView:startURLSchemeTask:);
        let stop = sel!(webView:stopURLSchemeTask:);
        let Ok(mut originals) = task_originals().lock() else { return };
        for class in AnyClass::classes().iter() {
            if !class.name().to_bytes().windows(17).any(|w| w == b"URLSchemeHandler_") {
                continue;
            }
            // Only wry's: they carry its two fields. Checked on every popup, so a handler class
            // made after the first one is guarded too; one already changed is left alone.
            let class_ptr = *class as *const AnyClass as *mut AnyClass;
            if originals.contains_key(&(class_ptr as usize))
                || class.instance_variable(c"webview_id").is_none()
                || class.instance_variable(c"protocol_index").is_none()
                || class.instance_method(start).is_none()
                || class.instance_method(stop).is_none()
            {
                continue;
            }
            unsafe {
                let ours_start: TaskImp = start_task;
                let ours_stop: TaskImp = stop_task;
                let old_start = ffi::class_replaceMethod(class_ptr, start, std::mem::transmute::<TaskImp, Imp>(ours_start), c"v@:@@".as_ptr());
                let old_stop = ffi::class_replaceMethod(class_ptr, stop, std::mem::transmute::<TaskImp, Imp>(ours_stop), c"v@:@@".as_ptr());
                if let (Some(a), Some(b)) = (old_start, old_stop) {
                    originals.insert(class_ptr as usize, (a, b));
                }
            }
        }
    }

    pub(super) fn watch(wk: *mut AnyObject) {
        if wk.is_null() {
            return;
        }
        if let Ok(mut set) = watched().lock() {
            set.insert(wk as usize);
        }
        // SAFETY: `wk` is the live WKWebView, and this runs on the main thread.
        let delegate: *mut AnyObject = unsafe { msg_send![wk, UIDelegate] };
        if delegate.is_null() {
            return;
        }
        ORIGINAL.get_or_init(|| unsafe {
            let class = ffi::object_getClass(delegate) as *mut AnyClass;
            let ours: CreateImp = create;
            ffi::class_replaceMethod(
                class,
                sel!(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:),
                std::mem::transmute::<CreateImp, Imp>(ours),
                c"@@:@@@@".as_ptr(),
            )
        });
    }

    pub(super) fn forget(wk: *mut AnyObject) {
        if let Ok(mut set) = watched().lock() {
            set.remove(&(wk as usize));
        }
        // Its popups close with it: a sign-in window has nothing to report back to any more.
        let windows: Vec<Retained<AnyObject>> =
            POPUPS.with(|p| p.borrow().iter().filter(|x| x.opener == wk as usize).map(|x| x.window.clone()).collect());
        for window in windows {
            // SAFETY: a live NSWindow, on the main thread; `windowWillClose:` lets it go.
            unsafe {
                let _: () = msg_send![&*window, close];
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_opens_in_the_same_browser() {
        assert_eq!(place("https://example.com/docs", false), Place::ThisBrowser);
        assert_eq!(place("http://localhost:3000/", false), Place::ThisBrowser);
        assert_eq!(place("file:///tmp/a.html", false), Place::ThisBrowser);
    }

    #[test]
    fn a_sized_open_gets_its_own_window() {
        assert_eq!(place("https://accounts.example.com/o/oauth2", true), Place::OwnWindow);
        assert_eq!(place("about:blank", true), Place::OwnWindow);
    }

    #[test]
    fn an_empty_open_still_gets_a_window_the_page_can_fill() {
        assert_eq!(place("", false), Place::OwnWindow);
        assert_eq!(place("about:blank", false), Place::OwnWindow);
    }

    #[test]
    fn an_address_a_browser_cannot_show_goes_nowhere() {
        assert_eq!(place("mailto:dev@example.com", false), Place::Nowhere);
        assert_eq!(place("javascript:void(0)", false), Place::Nowhere);
    }
}
