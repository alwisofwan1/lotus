//! The Lotus browser engine behind Preview, the Chat and Code browsers and Canvas annotation: an
//! embedded webview per slot, the annotation overlay, and capture. Labels start
//! `lotus-browser-embed-`; the capability glob, the injected scripts and the reply scheme
//! `lotus-browser-annotation://` must change together with them.
use crate::browser_targets::{BrowserTargetRegistry, Jar, Owner};
use crate::AppError;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Runtime, Url, Webview,
    WebviewBuilder, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
};

pub const BROWSER_PREVIEW_WINDOW_LABEL: &str = "lotus-browser-window";
pub const BROWSER_PREVIEW_EMBED_LABEL_PREFIX: &str = "lotus-browser-embed";

/// Preview's own cookie and storage jar, apart from the app's default one that the agent-driven
/// Canvas Browser uses: a login made in Preview is not handed to an agent. One jar for every
/// Preview, so a login is made once. Fixed forever: a new value logs everyone out.
/// macOS 14+ only; wry falls back to the default jar on older macOS, Windows and Linux.
pub const BROWSER_PREVIEW_DATA_STORE: [u8; 16] = [
    0xB3, 0x9D, 0xAE, 0x22, 0xA7, 0x34, 0x42, 0x3B, 0xA1, 0xEC, 0x86, 0x78, 0x0F, 0x51, 0x7D, 0xE8,
];
pub const BROWSER_ANNOTATION_EVENT: &str = "lotus-browser-annotation";
/// A Preview page started or finished loading: `{ label, phase: "started" | "finished" }`.
/// WebKit's failures never reach wry, so the frontend reads a load that never finishes as stalled.
pub const BROWSER_PREVIEW_LOAD_EVENT: &str = "browser-preview-load";
/// The page's `document.title`, on load and whenever it changes: `{ "label", "title" }`.
pub const BROWSER_PREVIEW_TITLE_EVENT: &str = "browser-preview-title";
pub(crate) const BROWSER_ANNOTATION_SCHEME: &str = "lotus-browser-annotation";

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPreview {
    pub label: String,
    pub url: String,
    pub reused: bool,
    /// False while a local dev server is not listening yet: nothing was loaded, ask again later.
    pub reachable: bool,
}

#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserPreviewBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub fn normalize_browser_preview_url(value: &str) -> Result<Url, AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::Other(
            "Browser preview URL is required.".to_string(),
        ));
    }

    if let Some((scheme, _)) = trimmed.split_once(':') {
        if is_url_scheme(scheme)
            && !scheme.contains('.')
            && !is_loopback_without_scheme(trimmed)
            && scheme != "http"
            && scheme != "https"
        {
            return Err(AppError::Other(format!(
                "Unsupported browser preview URL scheme: {scheme}"
            )));
        }
    }

    let candidate = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if is_loopback_without_scheme(trimmed) {
        format!("http://{trimmed}")
    } else {
        format!("https://{trimmed}")
    };

    let url = Url::parse(&candidate)
        .map_err(|err| AppError::Other(format!("Invalid browser preview URL: {err}")))?;

    match url.scheme() {
        "http" | "https" => Ok(url),
        scheme => Err(AppError::Other(format!(
            "Unsupported browser preview URL scheme: {scheme}"
        ))),
    }
}

pub fn embedded_browser_preview_label(window_label: &str) -> String {
    format!(
        "{BROWSER_PREVIEW_EMBED_LABEL_PREFIX}-{}",
        sanitize_label(window_label)
    )
}

/// One browser per window, or with `slot` one per slot in it (the Chat stage keeps one per chat).
pub fn embedded_browser_preview_slot_label(window_label: &str, slot: Option<&str>) -> String {
    let base = embedded_browser_preview_label(window_label);
    match slot {
        Some(slot) => format!("{base}--{}", sanitize_label(slot)),
        None => base,
    }
}

fn sanitize_label(value: &str) -> String {
    value
        .chars()
        .map(|char| {
            if char.is_ascii_alphanumeric() || char == '-' || char == '_' {
                char
            } else {
                '-'
            }
        })
        .collect()
}

/// A `file://` page: WKWebView can't load it with its relative assets, so it goes through the
/// localhost serve route the Canvas Browser uses, confined to `root` (the chat's folder). The
/// address bar keeps the `file://` URL. The preview's label owns one random serve token,
/// removed on close.
fn serve_local_file<R: Runtime>(
    app: &AppHandle<R>,
    owner: &str,
    value: &str,
    root: Option<&str>,
) -> Result<(Url, String), AppError> {
    use crate::canvas_browser_local_files::{map_local_file_url, LocalFileServeStore};
    let root =
        root.ok_or_else(|| AppError::Other("Local files need a folder to open from.".into()))?;
    let store = app
        .try_state::<LocalFileServeStore>()
        .ok_or_else(|| AppError::Other("Local file serving is unavailable.".into()))?;
    let token = store.token_for(owner);
    let served = map_local_file_url(value, std::path::Path::new(root), &token, store.port())?;
    store.register(owner, std::path::PathBuf::from(root));
    Ok((served.serve, served.display))
}

/// Grants pages the pointer lock WKWebView refuses (a game's mouse look). See the script's header.
const POINTER_LOCK_SCRIPT: &str = include_str!("browser_preview_pointer_lock.js");
const POINTER_LOCK_SCHEME: &str = "lotus-preview-lock";

/// `lotus-preview-lock://on` → lock, `…://off` → release; any other address is not a lock request.
pub(crate) fn pointer_lock_request(url: &Url) -> Option<bool> {
    if url.scheme() != POINTER_LOCK_SCHEME {
        return None;
    }
    match url.host_str() {
        Some("on") => Some(true),
        Some("off") => Some(false),
        _ => None,
    }
}

/// Freezes the system cursor in place while mouse deltas still reach the page (what Safari does for a
/// real pointer lock), or lets it go. Releasing is always safe, so every exit path calls it.
fn set_pointer_lock<R: Runtime>(window: &Window<R>, on: bool) {
    if let Err(err) = window.set_cursor_grab(on) {
        eprintln!("[Preview] pointer lock {on}: {err}");
    }
}

pub fn open_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    value: &str,
    bounds: BrowserPreviewBounds,
    root: Option<&str>,
) -> Result<BrowserPreview, AppError> {
    validate_browser_preview_bounds(bounds)?;
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    let (url, url_string) = if crate::canvas_browser_local_files::is_file_url(value) {
        serve_local_file(app, &label, value, root)?
    } else {
        // Whether a local server listens yet is asked first, off the main thread
        // (`browser_preview_reachable`): this command runs on it, and that probe blocks.
        let url = normalize_browser_preview_url(value)?;
        let display = url.to_string();
        (url, display)
    };

    if let Some(webview) = app.get_webview(&label) {
        navigate_existing_embedded_browser_preview(&webview, url, bounds)?;
        unpark_embedded_browser_preview(&webview)?;
        return Ok(BrowserPreview {
            label,
            url: url_string,
            reused: true,
            reachable: true,
        });
    }

    let annotation_app = app.clone();
    let annotation_window_label = window.label().to_string();
    let annotation_webview_label = label.clone();
    let lock_window = window.clone();
    let mut builder = with_jar(WebviewBuilder::new(&label, WebviewUrl::External(url.clone())), Owner::Preview.jar())
        .initialization_script(POINTER_LOCK_SCRIPT)
        // The page's own alert/confirm/prompt reach the bar (#374); see browser_dialog.
        .initialization_script(crate::browser_dialog::PLUGIN_DIALOG_FALLBACK_SCRIPT)
        .initialization_script(crate::browser_find::FIND_KEY_SCRIPT)
        // The page's name for the address (#373), the same reporter as a Canvas browser's.
        .initialization_script(crate::canvas_browser::canvas_browser_title_script())
        // Console and network entries for an agent the human lets read this page (step 7).
        .initialization_script(crate::canvas_browser_snapshot::collector_init_script())
        // Downloads go to the Downloads folder; the bar shows them (#374).
        .on_download(crate::browser_download::handler())
        .on_page_load(|webview, payload| {
            let started = matches!(payload.event(), tauri::webview::PageLoadEvent::Started);
            track_page_load(&webview, started);
            if started {
                crate::browser_dialog::page_left(&webview);
                crate::browser_agent::page_started(&webview);
            }
            crate::browser_read::page_committed(&webview, payload.url());
            let _ = webview.emit_to(
                webview.window().label(),
                BROWSER_PREVIEW_LOAD_EVENT,
                serde_json::json!({ "label": webview.label(), "phase": if started { "started" } else { "finished" }, "url": payload.url().as_str() }),
            );
        })
        .on_navigation(move |url| {
            if let Some(on) = pointer_lock_request(url) {
                set_pointer_lock(&lock_window, on);
                return false;
            }
            if crate::browser_find::is_inspect_key(url) {
                // ⌥⌘I in the page. This runs on the main thread, inside the navigation decision.
                if let Some(page) = annotation_app.get_webview(&annotation_webview_label) {
                    open_page_inspector(&page);
                }
                return false;
            }
            if let Some(step) = crate::browser_find::zoom_key(url) {
                // ⌘+ / ⌘− / ⌘0 in the page zoom this page; the keyboard stays in the page.
                let _ = annotation_app.emit_to(
                    &annotation_window_label,
                    crate::browser_find::BROWSER_ZOOM_KEY_EVENT,
                    serde_json::json!({ "label": annotation_webview_label, "step": step }),
                );
                return false;
            }
            if crate::browser_find::is_find_key(url) {
                // The keyboard goes to the app, where the find field opens.
                if let Some(main) = annotation_app.get_webview(&annotation_window_label) {
                    let _ = main.set_focus();
                }
                let _ = annotation_app.emit_to(
                    &annotation_window_label,
                    crate::browser_find::BROWSER_FIND_KEY_EVENT,
                    serde_json::json!({ "label": annotation_webview_label }),
                );
                return false;
            }
            if let Some(payload) = parse_annotation_navigation_payload(url) {
                if let Some(title) = crate::canvas_browser::parse_canvas_browser_title_payload(&payload) {
                    let _ = annotation_app.emit_to(
                        &annotation_window_label,
                        BROWSER_PREVIEW_TITLE_EVENT,
                        serde_json::json!({ "label": annotation_webview_label, "title": title }),
                    );
                    return false;
                }
                // A page's answer to an agent's read (step 7), for the request that waits for it.
                if crate::canvas_browser::is_tool_result_payload(&payload) {
                    if let Some(rpc) = annotation_app.try_state::<crate::browser_page_rpc::PageRpc>() {
                        if let Err(why) = rpc.deliver(&annotation_webview_label, payload) {
                            eprintln!("[Preview] read reply for {annotation_webview_label} not delivered: {why:?}");
                        }
                    }
                    return false;
                }
                if payload.len() > MAX_ANNOTATION_BYTES || !targets(&annotation_app).is_picking(&annotation_webview_label) {
                    eprintln!("[Preview] dropped a pick from {annotation_webview_label}: not picking");
                    return false;
                }
                let _ = annotation_app.emit_to(
                    &annotation_window_label,
                    BROWSER_ANNOTATION_EVENT,
                    payload,
                );
                return false;
            }

            true
        });
    if let Some(user_agent) = crate::browser_page_guard::safari_user_agent() {
        builder = builder.user_agent(user_agent);
    }
    let webview = window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(|err| AppError::Other(err.to_string()))?;
    crate::browser_page_guard::deny_media_capture(&webview);
    crate::browser_download::save_attachments(&webview);
    crate::browser_popup::watch(&webview);
    crate::browser_dialog::watch(&webview);
    targets(app).opened(&label, Owner::Preview, bounds, url);

    Ok(BrowserPreview {
        label,
        url: url_string,
        reused: false,
        reachable: true,
    })
}

pub fn sync_embedded_browser_preview_bounds<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    bounds: BrowserPreviewBounds,
) -> Result<(), AppError> {
    validate_browser_preview_bounds(bounds)?;
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };

    set_embedded_browser_preview_bounds(&webview, bounds)
}

/// The smallest and largest page zoom the bar and a device frame may set.
pub const MIN_PREVIEW_ZOOM: f64 = 0.25;
pub const MAX_PREVIEW_ZOOM: f64 = 3.0;

pub fn clamp_preview_zoom(zoom: f64) -> f64 {
    if !zoom.is_finite() || zoom <= 0.0 {
        return 1.0;
    }
    zoom.clamp(MIN_PREVIEW_ZOOM, MAX_PREVIEW_ZOOM)
}

/// Page zoom for a slot's browser: the bar's zoom, or the scale that fits a device frame
/// (WKWebView `pageZoom`, so the page lays out at `width / zoom` CSS pixels).
pub fn set_embedded_browser_preview_zoom<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    zoom: f64,
) -> Result<(), AppError> {
    let Some(webview) = get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };
    webview
        .set_zoom(clamp_preview_zoom(zoom))
        .map_err(|err| AppError::Other(err.to_string()))
}

pub fn reload_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
) -> Result<(), AppError> {
    let Some(webview) = get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };
    // A first load that failed left no page: WebKit's reload is then a no-op, so load it again.
    match targets(app).reload_address(webview.label()) {
        Some(url) => webview.navigate(url),
        None => webview.reload(),
    }
    .map_err(|err| AppError::Other(err.to_string()))
}

pub fn go_back_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
) -> Result<(), AppError> {
    eval_embedded_browser_preview(app, window, slot, "history.back();")
}

pub fn go_forward_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
) -> Result<(), AppError> {
    eval_embedded_browser_preview(app, window, slot, "history.forward();")
}

pub fn start_embedded_browser_annotation_mode<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
) -> Result<(), AppError> {
    let Some(webview) = get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };
    targets(app).set_picking(webview.label(), true);

    webview
        .eval(embedded_browser_annotation_script())
        .map_err(|err| AppError::Other(err.to_string()))
}

pub fn emit_embedded_browser_annotation<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    webview: &Webview<R>,
    payload: String,
) -> Result<(), AppError> {
    let expected_label = embedded_browser_preview_label(window.label());
    let label = webview.label();
    if label != expected_label && !label.starts_with(&format!("{expected_label}--")) {
        return Err(AppError::Other(
            "Browser annotation events are only accepted from the embedded browser preview."
                .to_string(),
        ));
    }
    if payload.len() > MAX_ANNOTATION_BYTES {
        return Err(AppError::Other("Browser annotation is too large.".to_string()));
    }
    if !targets(app).is_picking(label) {
        return Err(AppError::Other(
            "Browser annotations are only accepted while picking.".to_string(),
        ));
    }

    app.emit_to(window.label(), BROWSER_ANNOTATION_EVENT, payload)
        .map_err(|err| AppError::Other(err.to_string()))
}

pub fn stop_embedded_browser_annotation_mode<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
) -> Result<(), AppError> {
    targets(app).set_picking(&embedded_browser_preview_slot_label(window.label(), slot), false);
    eval_embedded_browser_preview(
        app,
        window,
        slot,
        "window.__lotusBrowserAnnotationOverlay?.destroy?.();",
    )
}

/// Hides a browser without unloading it, so a Lotus popup can draw where it was.
pub fn set_embedded_browser_preview_visible<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    visible: bool,
) -> Result<(), AppError> {
    let Some(webview) = get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };
    // A hidden page can no longer release a lock it holds.
    if !visible {
        set_pointer_lock(window, false);
    }

    if visible { unpark_embedded_browser_preview(&webview) } else { park_embedded_browser_preview(&webview) }
}

/// A chat Preview browser as a PNG data URL: the element a pick names when `crop` is given
/// (falling back to the whole page if the crop is empty), or the whole page as a still frame.
pub async fn capture_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    crop: Option<crate::canvas_browser_screenshot::CanvasBrowserScreenshotCropRect>,
) -> Result<String, AppError> {
    use base64::Engine;

    let webview = get_embedded_browser_preview(app, window, slot)
        .ok_or_else(|| AppError::Other("The preview browser is not open.".into()))?;
    let png = crate::canvas_browser_screenshot::capture_webview_png(
        &webview,
        crate::canvas_browser_screenshot::resolve_screenshot_timeout(None),
    )
    .await?;
    let png = match &crop {
        Some(rect) => crate::canvas_browser_screenshot::crop_png_to_region(&png, rect).unwrap_or(png),
        None => png,
    };
    Ok(format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(png)
    ))
}

pub fn close_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
) -> Result<(), AppError> {
    // Its folder stops being served once the preview is gone.
    if let Some(store) = app.try_state::<crate::canvas_browser_local_files::LocalFileServeStore>() {
        store.remove(&embedded_browser_preview_slot_label(window.label(), slot));
    }
    set_pointer_lock(window, false);
    targets(app).remove(&embedded_browser_preview_slot_label(window.label(), slot));
    crate::browser_agent::closed(app, &embedded_browser_preview_slot_label(window.label(), slot));
    let Some(webview) = get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };

    close_webview(&webview)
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

fn eval_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    script: &str,
) -> Result<(), AppError> {
    let Some(webview) = get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };

    webview
        .eval(script)
        .map_err(|err| AppError::Other(err.to_string()))
}

pub(crate) fn get_embedded_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
) -> Option<Webview<R>> {
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    app.get_webview(&label)
}

/// Opens the Web Inspector on the page in this slot (⌥⌘I, #373). Only pages are inspectable in a
/// release build: Lotus's own windows turn it off (`tauri.conf.json`, `create_app_window`).
pub fn inspect_embedded_browser_preview<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>) -> Result<(), AppError> {
    let webview = get_embedded_browser_preview(app, window, slot).ok_or_else(|| AppError::Other("No page is open to inspect".into()))?;
    open_page_inspector(&webview);
    Ok(())
}

/// The inspector in a window of its own. Docked, WebKit squeezes it in beside the page inside
/// the page's own frame, which Lotus places by hand, so the page spilled over the Lotus UI.
fn open_page_inspector<R: Runtime>(webview: &Webview<R>) {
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

pub fn open_browser_preview<R: Runtime>(
    app: &AppHandle<R>,
    value: &str,
) -> Result<BrowserPreview, AppError> {
    let url = normalize_browser_preview_url(value)?;
    let url_string = url.to_string();

    if let Some(window) = app.get_webview_window(BROWSER_PREVIEW_WINDOW_LABEL) {
        navigate_existing_browser_preview(&window, url)?;
        return Ok(BrowserPreview {
            label: BROWSER_PREVIEW_WINDOW_LABEL.to_string(),
            url: url_string,
            reused: true,
            reachable: true,
        });
    }

    WebviewWindowBuilder::new(
        app,
        BROWSER_PREVIEW_WINDOW_LABEL,
        WebviewUrl::External(url),
    )
    .title("Lotus Browser")
    .data_store_identifier(BROWSER_PREVIEW_DATA_STORE)
    .inner_size(1200.0, 820.0)
    .min_inner_size(720.0, 480.0)
    .build()
    .map_err(|err| AppError::Other(err.to_string()))?;

    Ok(BrowserPreview {
        label: BROWSER_PREVIEW_WINDOW_LABEL.to_string(),
        url: url_string,
        reused: false,
        reachable: true,
    })
}

fn navigate_existing_embedded_browser_preview<R: Runtime>(
    webview: &Webview<R>,
    url: Url,
    bounds: BrowserPreviewBounds,
) -> Result<(), AppError> {
    targets(webview).navigated(webview.label(), url.clone());
    webview
        .navigate(url)
        .map_err(|err| AppError::Other(err.to_string()))?;
    set_embedded_browser_preview_bounds(webview, bounds)
}

fn set_embedded_browser_preview_bounds<R: Runtime>(
    webview: &Webview<R>,
    bounds: BrowserPreviewBounds,
) -> Result<(), AppError> {
    // A hidden browser keeps its place off-window; it takes these bounds when shown again.
    if !targets(webview).set_bounds(webview.label(), bounds) {
        return Ok(());
    }
    apply_embedded_browser_preview_bounds(webview, bounds)
}

fn apply_embedded_browser_preview_bounds<R: Runtime>(
    webview: &Webview<R>,
    bounds: BrowserPreviewBounds,
) -> Result<(), AppError> {
    webview
        .set_bounds(tauri::Rect {
            position: tauri::Position::Logical(LogicalPosition::new(bounds.x, bounds.y)),
            size: tauri::Size::Logical(LogicalSize::new(bounds.width, bounds.height)),
        })
        .map_err(|err| AppError::Other(err.to_string()))
}

/// Whether a Preview may load `value` now. A dev server still starting fails a load for good
/// (2026-11-11, -1004 in the unified log, then a blank page Reload could not bring back), so the
/// Preview waits for it instead. Async: the probe blocks up to 250 ms per address, and a sync
/// command would hold the main thread, freezing the whole window, once a second while it waits.
/// Whether a Preview can load `value` now: `"ok"`, `"refused"` (a local port nothing listens on
/// yet) or `"unknown-host"` (a name DNS does not know). WebKit reports neither of the last two to
/// wry, so without this the panel only says "Not loading" after `STALL_MS`.
pub async fn browser_preview_reachable(value: String) -> &'static str {
    if crate::canvas_browser_local_files::is_file_url(&value) {
        return "ok";
    }
    // A bad address is left for `open` to report.
    let Ok(url) = normalize_browser_preview_url(&value) else { return "ok" };
    let check = tauri::async_runtime::spawn_blocking(move || reachability(&url));
    // A slow resolver (offline, captive portal) is left to WebKit rather than holding the page.
    match tokio::time::timeout(std::time::Duration::from_millis(1500), check).await {
        Ok(Ok(answer)) => answer,
        _ => "ok",
    }
}

fn reachability(url: &Url) -> &'static str {
    if loopback_refuses(url) {
        return "refused";
    }
    let Some(host) = url.host_str() else { return "ok" };
    // An IP needs no lookup; a name is looked up once here, which also warms the cache WebKit uses.
    if host.trim_start_matches('[').trim_end_matches(']').parse::<std::net::IpAddr>().is_ok() {
        return "ok";
    }
    if url.socket_addrs(|| None).is_err() { "unknown-host" } else { "ok" }
}

/// Whether `url` is a local address nothing listens on yet. Anything not local is left to load.
pub(crate) fn loopback_refuses(url: &Url) -> bool {
    let Some(host) = url.host_str() else { return false };
    let local = host.eq_ignore_ascii_case("localhost")
        || host
            .trim_start_matches('[')
            .trim_end_matches(']')
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback() || ip.is_unspecified());
    if !local {
        return false;
    }
    // WebKit tries every address `localhost` has (::1 and 127.0.0.1); so does this.
    let Ok(addrs) = url.socket_addrs(|| None) else { return false };
    let timeout = std::time::Duration::from_millis(250);
    !addrs.is_empty() && !addrs.iter().any(|addr| std::net::TcpStream::connect_timeout(addr, timeout).is_ok())
}

const PARKED_AT: f64 = -100_000.0;

/// Largest pick payload: a few images of at most 8 MB each, as data URLs.
const MAX_ANNOTATION_BYTES: usize = 48 * 1024 * 1024;

/// Where each embedded browser is, as Tauri state (`browser_targets`).
pub(crate) fn targets<R: Runtime, M: Manager<R>>(manager: &M) -> tauri::State<'_, BrowserTargetRegistry> {
    manager.state::<BrowserTargetRegistry>()
}

/// Puts a new browser in its owner's cookie jar.
pub(crate) fn with_jar<R: Runtime>(builder: WebviewBuilder<R>, jar: Jar) -> WebviewBuilder<R> {
    match jar {
        Jar::User => builder.data_store_identifier(BROWSER_PREVIEW_DATA_STORE),
        Jar::Agent => builder,
    }
}

/// A page load event in any embedded browser. `started` is WebKit's commit: from then on the
/// page has an address Reload can repeat. A new document dropped the pick overlay, so it goes
/// back on while the human is picking.
pub(crate) fn track_page_load<R: Runtime>(webview: &Webview<R>, started: bool) {
    let targets = targets(webview.app_handle());
    if !targets.page_load(webview.label(), started) {
        return;
    }
    if let Some(owner) = targets.owner(webview.label()) {
        let _ = webview.eval(annotation_script(&owner));
    }
}

fn park_embedded_browser_preview<R: Runtime>(webview: &Webview<R>) -> Result<(), AppError> {
    targets(webview).park(webview.label());
    // A parked page is kept loaded, not unloaded: its video would play on, unseen.
    pause_all_media(webview);
    hide_off_window(webview)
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

fn unpark_embedded_browser_preview<R: Runtime>(webview: &Webview<R>) -> Result<(), AppError> {
    if let Some(bounds) = targets(webview).unpark(webview.label()) {
        apply_embedded_browser_preview_bounds(webview, bounds)?;
    }
    webview.show().map_err(|err| AppError::Other(err.to_string()))
}

fn navigate_existing_browser_preview<R: Runtime>(
    window: &WebviewWindow<R>,
    url: Url,
) -> Result<(), AppError> {
    window
        .navigate(url)
        .map_err(|err| AppError::Other(err.to_string()))?;
    window
        .show()
        .map_err(|err| AppError::Other(err.to_string()))?;
    window
        .set_focus()
        .map_err(|err| AppError::Other(err.to_string()))
}

pub(crate) fn parse_annotation_navigation_payload(url: &Url) -> Option<String> {
    if url.scheme() != BROWSER_ANNOTATION_SCHEME {
        return None;
    }

    let action = url.host_str().unwrap_or_default();
    if action == "cancel" {
        return Some(r#"{"action":"cancel"}"#.to_string());
    }

    if action != "selected" {
        return None;
    }

    url.query_pairs()
        .find_map(|(key, value)| (key == "payload").then(|| value.into_owned()))
}

// The raw string contains literal `{` / `}` escaped as `{{` / `}}` for
// `format!`. Rewriting it to a plain string literal would mean unescaping
// hundreds of CSS / JS braces — far riskier than tolerating this lint.
#[allow(clippy::useless_format)]
/// The pick overlay of a Preview.
pub(crate) fn embedded_browser_annotation_script() -> String {
    annotation_script(&Owner::Preview)
}

/// The pick overlay, sending its pick to the command that belongs to `owner`.
pub(crate) fn annotation_script(owner: &Owner) -> String {
    let (command, target_args) = match owner {
        Owner::Preview => ("browser_preview_emit_annotation", String::new()),
        Owner::Canvas { terminal_id } => (
            "emit_canvas_browser_annotation",
            format!(
                "\n      terminalId: {},",
                serde_json::to_string(terminal_id).unwrap_or_else(|_| "null".into())
            ),
        ),
    };
    format!(
        r##"
(() => {{
  const previous = window.__lotusBrowserAnnotationOverlay;
  if (previous && typeof previous.destroy === "function") previous.destroy();

  const style = document.createElement("style");
  style.dataset.lotusAnnotation = "style";
  style.textContent = `
    [data-lotus-annotation-root] {{
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      cursor: crosshair;
      pointer-events: auto;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }}
    [data-lotus-annotation-toolbar] {{
      position: fixed;
      left: 12px;
      top: 12px;
      display: flex;
      align-items: center;
      gap: 8px;
      border: 1px solid rgba(250, 204, 21, 0.32);
      border-radius: 7px;
      background: rgba(12, 12, 13, 0.88);
      color: #fef3c7;
      padding: 6px 8px;
      font-size: 11px;
      line-height: 1;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.38);
      backdrop-filter: blur(14px);
    }}
    [data-lotus-annotation-hover],
    [data-lotus-annotation-draft] {{
      position: fixed;
      border: 1px solid rgba(96, 165, 250, 0.95);
      background: rgba(59, 130, 246, 0.08);
      box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.5), 0 0 24px rgba(59, 130, 246, 0.22);
      border-radius: 4px;
      pointer-events: none;
    }}
    [data-lotus-annotation-draft] {{
      border-color: rgba(250, 204, 21, 0.95);
      background: rgba(250, 204, 21, 0.12);
      box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.5), 0 0 24px rgba(250, 204, 21, 0.18);
    }}
    [data-lotus-annotation-selected] {{
      position: fixed;
      border: 1px solid rgba(250, 204, 21, 0.95);
      background: rgba(250, 204, 21, 0.08);
      box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.5), 0 0 24px rgba(250, 204, 21, 0.16);
      border-radius: 4px;
      pointer-events: none;
    }}
    [data-lotus-annotation-label] {{
      position: fixed;
      transform: translateY(-100%);
      border: 1px solid rgba(96, 165, 250, 0.75);
      border-radius: 4px 4px 0 0;
      background: rgba(37, 99, 235, 0.9);
      color: white;
      padding: 2px 5px;
      font-size: 10px;
      font-weight: 600;
      line-height: 1.2;
      pointer-events: none;
      max-width: 260px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }}
    [data-lotus-annotation-composer] {{
      position: fixed;
      z-index: 2147483647;
      width: min(420px, calc(100vw - 32px));
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 12px;
      background: rgba(18, 18, 20, 0.94);
      color: rgba(255, 255, 255, 0.92);
      padding: 10px;
      box-shadow: 0 18px 60px rgba(0, 0, 0, 0.42);
      backdrop-filter: blur(16px);
      cursor: default;
    }}
    [data-lotus-annotation-composer][hidden] {{
      display: none;
    }}
    [data-lotus-annotation-tag] {{
      display: inline-flex;
      align-items: center;
      gap: 6px;
      border-radius: 7px;
      background: rgba(96, 165, 250, 0.16);
      color: #bfdbfe;
      padding: 4px 7px;
      font-size: 12px;
      font-weight: 600;
      line-height: 1;
      max-width: 100%;
    }}
    [data-lotus-annotation-input-row] {{
      display: flex;
      align-items: center;
      gap: 8px;
      margin-top: 8px;
    }}
    [data-lotus-annotation-input] {{
      min-width: 0;
      flex: 1;
      border: 0;
      outline: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.92);
      font-size: 13px;
      line-height: 20px;
    }}
    [data-lotus-annotation-input]::placeholder {{
      color: rgba(255, 255, 255, 0.35);
    }}
    [data-lotus-annotation-submit] {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      border: 0;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.28);
      color: white;
      font-size: 17px;
      line-height: 1;
      cursor: pointer;
    }}
  `;
  document.documentElement.appendChild(style);

  const root = document.createElement("div");
  root.dataset.lotusAnnotationRoot = "true";
  const toolbar = document.createElement("div");
  toolbar.dataset.lotusAnnotationToolbar = "true";
  toolbar.textContent = "Click an element or drag a region. Toggle Annotate to stop.";
  const hoverBox = document.createElement("div");
  hoverBox.dataset.lotusAnnotationHover = "true";
  const label = document.createElement("div");
  label.dataset.lotusAnnotationLabel = "true";
  const draft = document.createElement("div");
  draft.dataset.lotusAnnotationDraft = "true";
  draft.hidden = true;
  const selectedLayer = document.createElement("div");
  selectedLayer.dataset.lotusAnnotationSelectedLayer = "true";
  const composer = document.createElement("div");
  composer.dataset.lotusAnnotationComposer = "true";
  composer.hidden = true;
  const composerTag = document.createElement("div");
  composerTag.dataset.lotusAnnotationTag = "true";
  const composerRow = document.createElement("div");
  composerRow.dataset.lotusAnnotationInputRow = "true";
  const composerInput = document.createElement("input");
  composerInput.dataset.lotusAnnotationInput = "true";
  composerInput.placeholder = "Describe the change or press Enter to add to chat";
  const composerSubmit = document.createElement("button");
  composerSubmit.type = "button";
  composerSubmit.dataset.lotusAnnotationSubmit = "true";
  composerSubmit.textContent = "↑";
  composerSubmit.setAttribute("aria-label", "Add browser annotation to chat");
  composerRow.append(composerInput, composerSubmit);
  composer.append(composerTag, composerRow);
  root.append(toolbar, selectedLayer, hoverBox, label, draft, composer);
  document.documentElement.appendChild(root);

  let start = null;
  let dragging = false;
  let lastElement = null;
  let pendingPayload = null;
  let pendingElement = null;

  const destroy = () => {{
    document.removeEventListener("keydown", onKeyDown, true);
    root.removeEventListener("mousemove", onMouseMove, true);
    root.removeEventListener("mousedown", onMouseDown, true);
    root.removeEventListener("mouseup", onMouseUp, true);
    root.removeEventListener("mouseleave", onMouseLeave, true);
    root.remove();
    style.remove();
    if (window.__lotusBrowserAnnotationOverlay?.destroy === destroy) {{
      delete window.__lotusBrowserAnnotationOverlay;
    }}
  }};

  const isComposerTarget = (target) => target instanceof Element && Boolean(target.closest("[data-lotus-annotation-composer]"));
  const isAnnotationSubmitKey = (event) => (event.key === "Enter" || event.key === "NumpadEnter") && !event.shiftKey && !event.isComposing;

  const attrSelector = (name, value) => `[${{name}}=${{JSON.stringify(String(value))}}]`;
  const safeIdent = (value) => {{
    const normalized = String(value || "");
    return /^[a-zA-Z_-][a-zA-Z0-9_-]*$/.test(normalized) ? normalized : "";
  }};

  const elementAt = (x, y) => {{
    root.style.pointerEvents = "none";
    let element = document.elementFromPoint(x, y);
    while (element && element.shadowRoot) {{
      const deeper = element.shadowRoot.elementFromPoint(x, y);
      if (!deeper || deeper === element) break;
      element = deeper;
    }}
    root.style.pointerEvents = "auto";
    return element instanceof HTMLElement ? element : null;
  }};

  const elementArea = (element) => {{
    if (!element) return Number.POSITIVE_INFINITY;
    const rect = element.getBoundingClientRect();
    return Math.max(1, rect.width) * Math.max(1, rect.height);
  }};

  const bestElementForRect = (rect, endX, endY) => {{
    const candidates = [
      elementAt(rect.x + rect.width / 2, rect.y + rect.height / 2),
      elementAt(endX, endY),
      elementAt(rect.x + 1, rect.y + 1),
      elementAt(rect.x + rect.width - 1, rect.y + rect.height - 1),
    ].filter(Boolean);
    if (!candidates.length) return null;
    return candidates.sort((left, right) => elementArea(left) - elementArea(right))[0];
  }};

  const selectorFor = (element) => {{
    if (!element) return "browser-preview";
    if (element.id) {{
      const safeId = safeIdent(element.id);
      return safeId ? "#" + safeId : attrSelector("id", element.id);
    }}
    const testId = element.getAttribute("data-testid") || element.getAttribute("data-test");
    if (testId) return attrSelector("data-testid", testId);
    const parts = [];
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.body) {{
      let part = current.tagName.toLowerCase();
      const classes = Array.from(current.classList || []).map(safeIdent).filter(Boolean).slice(0, 2);
      if (classes.length) part += "." + classes.join(".");
      const parent = current.parentElement;
      if (parent) {{
        const siblings = Array.from(parent.children).filter((child) => child.tagName === current.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${{siblings.indexOf(current) + 1}})`;
      }}
      parts.unshift(part);
      if (parts.length >= 4) break;
      current = parent;
    }}
    return parts.join(" > ") || element.tagName.toLowerCase();
  }};

  const labelFor = (element) => {{
    if (!element) return "Browser region";
    const aria = element.getAttribute("aria-label");
    const text = (aria || readElementText(element)).replace(/\\s+/g, " ").trim();
    return text ? `${{element.tagName.toLowerCase()}}: ${{text.slice(0, 72)}}` : element.tagName.toLowerCase();
  }};

  const readElementText = (element) => {{
    if (!element) return "";
    const value = "value" in element ? element.value : "";
    const placeholder = element.getAttribute("placeholder") || "";
    const aria = element.getAttribute("aria-label") || "";
    const title = element.getAttribute("title") || "";
    const name = element.getAttribute("name") || "";
    const text = element.innerText || element.textContent || "";
    return (value || placeholder || aria || title || text || name || "").replace(/\\s+/g, " ").trim().slice(0, 500);
  }};

  const summarizeElement = (element) => {{
    if (!element) return [];
    const summary = [];
    const tag = element.tagName.toLowerCase();
    const role = element.getAttribute("role");
    summary.push(role ? `element: ${{tag}} role=${{role}}` : `element: ${{tag}}`);

    const images = Array.from(element.matches("img") ? [element] : element.querySelectorAll("img")).slice(0, 6);
    if (images.length) {{
      summary.push(`images: ${{images.length}} visible sample${{images.length === 1 ? "" : "s"}}`);
      for (const image of images.slice(0, 4)) {{
        const alt = image.getAttribute("alt") || image.getAttribute("aria-label") || "";
        const src = image.currentSrc || image.src || "";
        const srcLabel = src ? src.split("?")[0].split("/").slice(-2).join("/") : "";
        summary.push(`image: ${{alt || srcLabel || "untitled image"}}`);
      }}
    }}

    const links = Array.from(element.matches("a") ? [element] : element.querySelectorAll("a"))
      .map((link) => (link.innerText || link.textContent || link.getAttribute("aria-label") || "").replace(/\\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 5);
    if (links.length) summary.push(`links/buttons: ${{links.join(" | ")}}`);

    const buttons = Array.from(element.matches("button,input[type='button'],input[type='submit']") ? [element] : element.querySelectorAll("button,input[type='button'],input[type='submit']"))
      .map(readElementText)
      .filter(Boolean)
      .slice(0, 5);
    if (buttons.length) summary.push(`actions: ${{buttons.join(" | ")}}`);

    return summary.slice(0, 8);
  }};

  // Design details for the agent (Orca's Design Mode): the styles that decide how it looks, a
  // short piece of its HTML, and, on a React dev build, the component that drew it.
  const STYLE_PROPS = ["display", "position", "width", "height", "margin", "padding", "gap", "color",
    "background-color", "font-family", "font-size", "font-weight", "line-height", "text-align",
    "border", "border-radius", "box-shadow", "opacity"];
  const EMPTY_STYLE = ["", "none", "normal", "auto", "0px", "rgba(0, 0, 0, 0)", "static", "1"];
  const stylesFor = (element) => {{
    if (!element) return {{}};
    const computed = window.getComputedStyle(element);
    const styles = {{}};
    for (const prop of STYLE_PROPS) {{
      const value = computed.getPropertyValue(prop).trim();
      if (!EMPTY_STYLE.includes(value) && !/^0px none/.test(value)) styles[prop] = value.slice(0, 120);
    }}
    return styles;
  }};
  const htmlFor = (element) => {{
    if (!element) return "";
    const html = (element.outerHTML || "").replace(/\s+/g, " ").trim();
    return html.length > 600 ? html.slice(0, 600) + "…" : html;
  }};
  const reactComponentFor = (element) => {{
    try {{
      const key = element && Object.keys(element).find((k) => k.startsWith("__reactFiber$"));
      for (let fiber = key ? element[key] : null, hops = 0; fiber && hops < 40; fiber = fiber.return, hops++) {{
        const type = fiber.type;
        const name = type && typeof type !== "string" ? type.displayName || type.name : "";
        if (name && /^[A-Z]/.test(name)) return name;
      }}
    }} catch (_) {{}}
    return "";
  }};

  const sanitizeAttachmentName = (value) => {{
    const normalized = String(value || "browser-selection").trim().toLowerCase();
    return normalized
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 72) || "browser-selection";
  }};

  const imageExtensionFor = (mimeType, src) => {{
    if (mimeType === "image/png") return "png";
    if (mimeType === "image/webp") return "webp";
    if (mimeType === "image/gif") return "gif";
    if (mimeType === "image/svg+xml") return "svg";
    const pathExtension = String(src || "").split("?")[0].split(".").pop();
    return pathExtension && /^[a-z0-9]{{2,5}}$/i.test(pathExtension) ? pathExtension.toLowerCase() : "jpg";
  }};

  const primaryImagesFor = (element) => {{
    if (!element) return [];
    const images = Array.from(element.matches("img") ? [element] : element.querySelectorAll("img"));
    return images
      .filter((image) => {{
        const rect = image.getBoundingClientRect();
        return rect.width >= 16 && rect.height >= 16;
      }})
      .sort((left, right) => {{
        const leftRect = left.getBoundingClientRect();
        const rightRect = right.getBoundingClientRect();
        return (rightRect.width * rightRect.height) - (leftRect.width * leftRect.height);
      }})
      .slice(0, 1);
  }};

  const readBlobAsDataUrl = (blob) => new Promise((resolve, reject) => {{
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error || new Error("Failed to read image blob."));
    reader.readAsDataURL(blob);
  }});

  const visualAttachmentsFor = async (element) => {{
    const attachments = [];
    for (const image of primaryImagesFor(element)) {{
      const src = image.currentSrc || image.src || "";
      const alt = image.getAttribute("alt") || image.getAttribute("aria-label") || image.getAttribute("title") || "";
      if (!src) continue;
      try {{
        let content = "";
        let mimeType = "image/*";
        if (src.startsWith("data:image/")) {{
          content = src;
          mimeType = src.slice(5, src.indexOf(";")) || "image/*";
        }} else if (/^https?:\/\//i.test(src)) {{
          const response = await fetch(src, {{ mode: "cors", credentials: "omit", cache: "force-cache" }});
          if (!response.ok) continue;
          const blob = await response.blob();
          if (!blob.type.startsWith("image/") || blob.size > 8 * 1024 * 1024) continue;
          mimeType = blob.type;
          content = await readBlobAsDataUrl(blob);
        }}
        if (!content.startsWith("data:image/")) continue;
        const extension = imageExtensionFor(mimeType, src);
        const srcName = src.split("?")[0].split("/").pop() || "browser-selection";
        const name = `${{sanitizeAttachmentName(alt || srcName)}}.${{extension}}`;
        attachments.push({{ name, content, mimeType, previewUrl: content }});
      }} catch (error) {{
        console.warn("[CodeChat] Failed to capture browser annotation image.", error);
      }}
    }}
    return attachments;
  }};

  const setBox = (node, rect) => {{
    node.style.left = `${{Math.max(0, rect.x)}}px`;
    node.style.top = `${{Math.max(0, rect.y)}}px`;
    node.style.width = `${{Math.max(0, rect.width)}}px`;
    node.style.height = `${{Math.max(0, rect.height)}}px`;
  }};

  const payloadForElement = (element, rect) => ({{
    id: `browser-${{Date.now().toString(36)}}-${{Math.random().toString(36).slice(2, 8)}}`,
    action: "selected",
    url: window.location.href,
    title: document.title || "",
    selector: selectorFor(element),
    label: labelFor(element),
    text: readElementText(element),
    status: "pending",
    createdAt: new Date().toISOString(),
    classes: element ? Array.from(element.classList || []).slice(0, 12) : [],
    summary: summarizeElement(element),
    computedStyles: stylesFor(element),
    outerHTML: htmlFor(element),
    reactComponent: reactComponentFor(element),
    boundingBox: {{
      x: Math.round(rect.x + window.scrollX),
      y: Math.round(rect.y + window.scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }},
    viewport: {{
      width: window.innerWidth,
      height: window.innerHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    }},
  }});

  const persistSelection = (payload) => {{
    selectedLayer.replaceChildren();
    const box = document.createElement("div");
    box.dataset.lotusAnnotationSelected = "true";
    const viewportRect = {{
      x: payload.boundingBox.x - window.scrollX,
      y: payload.boundingBox.y - window.scrollY,
      width: payload.boundingBox.width,
      height: payload.boundingBox.height,
    }};
    setBox(box, viewportRect);
    const selectionLabel = document.createElement("div");
    selectionLabel.dataset.lotusAnnotationLabel = "true";
    selectionLabel.textContent = payload.label || "Browser selection";
    selectionLabel.style.left = `${{Math.max(0, viewportRect.x)}}px`;
    selectionLabel.style.top = `${{Math.max(18, viewportRect.y)}}px`;
    selectedLayer.append(box, selectionLabel);
  }};

  const placeComposer = (payload) => {{
    const viewportRect = {{
      x: payload.boundingBox.x - window.scrollX,
      y: payload.boundingBox.y - window.scrollY,
      width: payload.boundingBox.width,
      height: payload.boundingBox.height,
    }};
    const preferredLeft = viewportRect.x;
    const preferredTop = viewportRect.y + viewportRect.height + 12;
    const maxLeft = Math.max(16, window.innerWidth - 436);
    const maxTop = Math.max(16, window.innerHeight - 128);
    composer.style.left = `${{Math.min(Math.max(16, preferredLeft), maxLeft)}}px`;
    composer.style.top = `${{Math.min(Math.max(16, preferredTop), maxTop)}}px`;
  }};

  const stageSelection = (payload, element) => {{
    pendingPayload = payload;
    pendingElement = element || null;
    persistSelection(payload);
    composerTag.textContent = payload.selector || payload.label || "Browser selection";
    composerInput.value = "";
    composer.hidden = false;
    placeComposer(payload);
    requestAnimationFrame(() => composerInput.focus());
  }};

  const send = (payload) => {{
    const emitViaNavigation = (payload) => {{
      const encodedPayload = encodeURIComponent(JSON.stringify(payload));
      window.location.href = `lotus-browser-annotation://selected?payload=${{encodedPayload}}`;
    }};
    const navigationPayload = payload.visualAttachments?.length
      ? {{ ...payload, visualAttachments: payload.visualAttachments.map((attachment) => ({{
        name: attachment.name,
        mimeType: attachment.mimeType,
      }})) }}
      : payload;
    const invoke = window.__TAURI_INTERNALS__?.invoke;
    emitViaNavigation(navigationPayload);
    if (typeof invoke !== "function") {{
      console.warn("[CodeChat] Browser annotation bridge is unavailable.");
      return;
    }}
    invoke("{command}", {{{target_args}
      payload: JSON.stringify(payload),
    }}).catch((error) => {{
      console.warn("[CodeChat] Failed to emit browser annotation.", error);
    }});
  }};

  const submitPendingSelection = () => {{
    if (!pendingPayload) return;
    const element = pendingElement;
    // boundingBox/viewport were staged when the element was first selected — the user may have
    // spent seconds typing their message, during which the page can scroll or reflow (e.g. a
    // dynamically-loading grid). Re-measure the LIVE element now so a pixel-precise crop (the
    // native screenshot) targets where the element actually is, not where it was at selection
    // time. A detached/zero-size element (removed from the DOM meanwhile) falls back to the
    // staged rect rather than submitting a degenerate box.
    const freshRect = element ? element.getBoundingClientRect() : null;
    const freshMeasurement = freshRect && freshRect.width > 0 && freshRect.height > 0
      ? {{
          boundingBox: {{
            x: Math.round(freshRect.x + window.scrollX),
            y: Math.round(freshRect.y + window.scrollY),
            width: Math.round(freshRect.width),
            height: Math.round(freshRect.height),
          }},
          viewport: {{
            width: window.innerWidth,
            height: window.innerHeight,
            scrollX: window.scrollX,
            scrollY: window.scrollY,
          }},
        }}
      : {{}};
    const payload = {{
      ...pendingPayload,
      ...freshMeasurement,
      message: composerInput.value.trim(),
    }};
    composer.hidden = true;
    // The annotation screenshot is captured shortly after this submit (via the main app,
    // several async hops later). Clear the selection box + element label AND the hint
    // toolbar now so that native capture shows the pure page pixels — not the overlay's
    // own blue ring / "img" badge / hint bar. Re-entering annotation mode re-evals this
    // script, which destroys and recreates the overlay, so no restore is needed.
    selectedLayer.replaceChildren(); // clear selection chrome before screenshot capture
    toolbar.style.display = "none"; // hide hint before screenshot capture
    pendingPayload = null;
    pendingElement = null;
    send(payload);
    visualAttachmentsFor(element).then((visualAttachments) => {{
      if (visualAttachments.length) {{
        send({{ ...payload, visualAttachments }});
      }}
    }}).catch((error) => {{
      console.warn("[CodeChat] Failed to capture browser annotation image.", error);
    }});
  }};

  composer.addEventListener("mousedown", (event) => {{
    event.stopPropagation();
  }}, true);
  composer.addEventListener("mouseup", (event) => {{
    event.stopPropagation();
  }}, true);
  composerSubmit.addEventListener("click", (event) => {{
    event.preventDefault();
    event.stopPropagation();
    submitPendingSelection();
  }});
  composerInput.addEventListener("keydown", (event) => {{
    event.stopPropagation();
    if (isAnnotationSubmitKey(event)) {{
      event.preventDefault();
      submitPendingSelection();
    }}
    if (event.key === "Escape") {{
      event.preventDefault();
      pendingPayload = null;
      composer.hidden = true;
      selectedLayer.replaceChildren();
    }}
  }});

  function onMouseMove(event) {{
    if (isComposerTarget(event.target)) return;
    const element = elementAt(event.clientX, event.clientY);
    lastElement = element;
    if (!dragging && element) {{
      const rect = element.getBoundingClientRect();
      setBox(hoverBox, rect);
      label.textContent = labelFor(element);
      label.style.left = `${{Math.max(0, rect.left)}}px`;
      label.style.top = `${{Math.max(18, rect.top)}}px`;
    }}
    if (dragging && start) {{
      const x = Math.min(start.x, event.clientX);
      const y = Math.min(start.y, event.clientY);
      const width = Math.abs(event.clientX - start.x);
      const height = Math.abs(event.clientY - start.y);
      setBox(draft, {{ x, y, width, height }});
      draft.hidden = false;
    }}
  }}

  function onMouseDown(event) {{
    if (event.button !== 0) return;
    if (isComposerTarget(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    start = {{ x: event.clientX, y: event.clientY }};
    dragging = true;
    draft.hidden = true;
  }}

  function onMouseUp(event) {{
    if (isComposerTarget(event.target)) return;
    if (!dragging || !start) return;
    event.preventDefault();
    event.stopPropagation();
    const width = Math.abs(event.clientX - start.x);
    const height = Math.abs(event.clientY - start.y);
    dragging = false;
    draft.hidden = true;

    if (width >= 8 && height >= 8) {{
      const rect = {{
        x: Math.min(start.x, event.clientX),
        y: Math.min(start.y, event.clientY),
        width,
        height,
      }};
      const element = bestElementForRect(rect, event.clientX, event.clientY);
      stageSelection(payloadForElement(element, rect), element);
      return;
    }}

    const element = elementAt(event.clientX, event.clientY) || lastElement;
    if (!element) return;
    stageSelection(payloadForElement(element, element.getBoundingClientRect()), element);
  }}

  function onMouseLeave() {{
    hoverBox.style.width = "0";
    hoverBox.style.height = "0";
    label.textContent = "";
  }}

  function onKeyDown(event) {{
    if (pendingPayload && !composer.hidden && isAnnotationSubmitKey(event)) {{
      event.preventDefault();
      event.stopPropagation();
      submitPendingSelection();
      return;
    }}
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    start = null;
    dragging = false;
    draft.hidden = true;
    pendingPayload = null;
    composer.hidden = true;
    selectedLayer.replaceChildren();
  }}

  document.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("mousemove", onMouseMove, true);
  root.addEventListener("mousedown", onMouseDown, true);
  root.addEventListener("mouseup", onMouseUp, true);
  root.addEventListener("mouseleave", onMouseLeave, true);
  window.__lotusBrowserAnnotationOverlay = {{ destroy }};
}})();
"##,
        command = command,
        target_args = target_args,
    )
}

fn validate_browser_preview_bounds(bounds: BrowserPreviewBounds) -> Result<(), AppError> {
    if bounds.width < 120.0 || bounds.height < 120.0 {
        return Err(AppError::Other(
            "Browser preview pane is too small to embed a native WebView.".to_string(),
        ));
    }

    if !bounds.x.is_finite()
        || !bounds.y.is_finite()
        || !bounds.width.is_finite()
        || !bounds.height.is_finite()
    {
        return Err(AppError::Other(
            "Browser preview pane bounds are invalid.".to_string(),
        ));
    }

    Ok(())
}

fn is_loopback_without_scheme(value: &str) -> bool {
    let host = value
        .split_once('/')
        .map(|(host, _)| host)
        .unwrap_or(value)
        .split_once(':')
        .map(|(host, _)| host)
        .unwrap_or(value);

    matches!(host, "localhost" | "127.0.0.1" | "0.0.0.0")
}

fn is_url_scheme(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };

    first.is_ascii_alphabetic()
        && chars.all(|char| char.is_ascii_alphanumeric() || matches!(char, '+' | '-' | '.'))
}

#[cfg(test)]
mod tests {
    #[test]
    fn preview_zoom_is_clamped_and_defaults_to_one() {
        assert_eq!(super::clamp_preview_zoom(f64::NAN), 1.0);
        assert_eq!(super::clamp_preview_zoom(0.0), 1.0);
        assert_eq!(super::clamp_preview_zoom(0.1), super::MIN_PREVIEW_ZOOM);
        assert_eq!(super::clamp_preview_zoom(9.0), super::MAX_PREVIEW_ZOOM);
        assert_eq!(super::clamp_preview_zoom(0.66), 0.66);
    }

    use super::normalize_browser_preview_url;
    use super::{
        embedded_browser_annotation_script, embedded_browser_preview_label,
        parse_annotation_navigation_payload, BrowserPreviewBounds,
    };
    use std::{fs, process::Command};
    use tauri::Url;

    /// The page's IPC channel for a pick (the one that carries its pictures) is granted by URL
    /// pattern, and `http://*` matches only the default port: every dev server and every local
    /// file (served on the API port) was refused, so only the URL-scheme channel got through.
    #[test]
    fn annotation_capability_admits_pages_on_any_port() {
        use std::str::FromStr;
        use tauri::utils::acl::RemoteUrlPattern;
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/browser-preview-annotation.json")).unwrap();
        let patterns: Vec<RemoteUrlPattern> = capability["remote"]["urls"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| RemoteUrlPattern::from_str(p.as_str().unwrap()).unwrap())
            .collect();
        for page in ["http://localhost:3000/", "http://127.0.0.1:5173/a", "http://localhost/", "https://example.com/", "https://example.com:8443/"] {
            let url = Url::parse(page).unwrap();
            assert!(patterns.iter().any(|p| p.test(&url)), "{page} is not admitted");
        }
        assert_eq!(capability["webviews"], serde_json::json!(["lotus-browser-embed-*"]));
    }

    #[test]
    fn loopback_refuses_only_a_local_port_nothing_listens_on() {
        use super::loopback_refuses;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let at = |host: &str| Url::parse(&format!("http://{host}:{port}/")).unwrap();
        assert!(!loopback_refuses(&at("127.0.0.1")));
        drop(listener);
        assert!(loopback_refuses(&at("127.0.0.1")));
        assert!(loopback_refuses(&at("[::1]")));
        // Not local: left to load, whatever the network says.
        assert!(!loopback_refuses(&Url::parse("https://example.invalid/").unwrap()));
    }

    #[test]
    fn reachability_names_a_host_dns_does_not_know() {
        use super::reachability;
        // `.invalid` never resolves (RFC 6761).
        assert_eq!(reachability(&Url::parse("https://lotus-preview-test.invalid/").unwrap()), "unknown-host");
        assert_eq!(reachability(&Url::parse("http://127.0.0.1:1/").unwrap()), "refused");
        assert_eq!(reachability(&Url::parse("https://93.184.216.34/").unwrap()), "ok");
    }

    #[test]
    fn normalize_browser_preview_url_defaults_loopback_to_http() {
        let url = normalize_browser_preview_url("localhost:5173").unwrap();
        assert_eq!(url.as_str(), "http://localhost:5173/");
    }

    #[test]
    fn normalize_browser_preview_url_defaults_domains_to_https() {
        let url = normalize_browser_preview_url("google.com").unwrap();
        assert_eq!(url.as_str(), "https://google.com/");
    }

    #[test]
    fn normalize_browser_preview_url_rejects_unsupported_schemes() {
        let error = normalize_browser_preview_url("javascript:alert(1)").unwrap_err();
        assert!(error
            .to_string()
            .contains("Unsupported browser preview URL scheme"));
    }

    #[test]
    fn embedded_browser_preview_slot_label_is_scoped_to_window_and_slot() {
        assert_eq!(
            super::embedded_browser_preview_slot_label("main", Some("thread/1")),
            "lotus-browser-embed-main--thread-1"
        );
        assert_eq!(
            super::embedded_browser_preview_slot_label("main", None),
            embedded_browser_preview_label("main")
        );
    }

    #[test]
    fn embedded_browser_preview_label_is_scoped_to_window() {
        assert_eq!(
            embedded_browser_preview_label("window-a/b"),
            "lotus-browser-embed-window-a-b"
        );
    }

    #[test]
    fn browser_preview_bounds_deserialize_from_camel_case() {
        let bounds: BrowserPreviewBounds = serde_json::from_value(serde_json::json!({
            "x": 10,
            "y": 20,
            "width": 320,
            "height": 240,
        }))
        .unwrap();

        assert_eq!(bounds.width, 320.0);
    }

    #[test]
    fn parses_annotation_navigation_payload() {
        let url = Url::parse("lotus-browser-annotation://selected?payload=%7B%22url%22%3A%22https%3A%2F%2Fexample.com%22%7D").unwrap();

        assert_eq!(
            parse_annotation_navigation_payload(&url).as_deref(),
            Some(r#"{"url":"https://example.com"}"#)
        );
    }

    #[test]
    fn annotation_script_uses_ipc_bridge() {
        let script = embedded_browser_annotation_script();

        assert!(script.contains("browser_preview_emit_annotation"));
        assert!(script.contains("window.__TAURI_INTERNALS__?.invoke"));
        assert!(script.contains("data-lotus-annotation-selected"));
        assert!(script.contains("data-lotus-annotation-composer"));
        assert!(script.contains("selectedLayer.replaceChildren()"));
        assert!(script.contains("message: composerInput.value.trim()"));
        assert!(script.contains("createdAt: new Date().toISOString()"));
        assert!(script.contains(
            "const attrSelector = (name, value) => `[${name}=${JSON.stringify(String(value))}]`;"
        ));
        assert!(script.contains("const safeIdent = (value) =>"));
        assert!(!script.contains(r#"replace(/[^a-zA-Z0-9_-]/g, "\\$&")"#));
        assert!(script.contains("isAnnotationSubmitKey(event)"));
        assert!(script.contains("!composer.hidden"));
        assert!(script.contains("emitViaNavigation(navigationPayload);"));
        assert!(script.contains("lotus-browser-annotation://selected?payload="));
        assert!(script.contains(
            "id: `browser-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`"
        ));
        assert!(script.contains("bestElementForRect(rect, event.clientX, event.clientY)"));
        assert!(script.contains("readElementText(element)"));
        assert!(script.contains("summarizeElement(element)"));
        assert!(script.contains("computedStyles: stylesFor(element)"));
        assert!(script.contains("outerHTML: htmlFor(element)"));
        assert!(script.contains("visualAttachmentsFor(element)"));
        assert!(script.contains("send(payload);"));
        assert!(script.contains("send({ ...payload, visualAttachments });"));
        assert!(script.contains("readBlobAsDataUrl(blob)"));
        assert!(script.contains("blob.size > 8 * 1024 * 1024"));
        assert!(script.contains("images.length"));
        assert!(script.contains("element.value"));
        assert!(!script.contains("window.open"));
        assert!(script.contains("Toggle Annotate to stop"));
        assert!(!script.contains("://cancel"));
        assert!(script.contains("data-lotus-annotation-root"));
        assert!(script.contains("document.elementFromPoint"));
    }

    #[test]
    fn annotation_script_remeasures_the_element_at_submit_time() {
        // boundingBox is staged when the element is first selected, but the user can spend
        // several seconds typing their annotation message before submitting — during that gap
        // a dynamic page (e.g. YouTube's homepage grid) can scroll or reflow, leaving the staged
        // rect stale. A stale rect only degraded a text hint before; now it drives a pixel-precise
        // native screenshot crop, so submit must re-measure the live element, not reuse the stage-
        // time snapshot verbatim.
        let script = embedded_browser_annotation_script();

        assert!(
            script.contains("const freshRect = element ? element.getBoundingClientRect() : null;")
        );
        assert!(script.contains("freshRect.width > 0 && freshRect.height > 0"));
    }

    #[test]
    fn annotation_script_clears_selection_chrome_on_submit_so_it_is_not_captured() {
        // The selection box + element label are drawn into `selectedLayer` so the user sees
        // what they picked while typing. But the annotation screenshot is captured shortly
        // after submit — if that chrome is still in the DOM it bleeds into the crop (a blue
        // ring + an "img" badge over the captured element). Submit must clear it, so the
        // layer is cleared in TWO places: when a selection is (re)drawn, and again on submit.
        let script = embedded_browser_annotation_script();
        assert!(
            script.contains("selectedLayer.replaceChildren(); // clear selection chrome before screenshot capture"),
            "submitPendingSelection must clear the selection chrome so it is not captured"
        );
        assert!(
            script.contains("toolbar.style.display = \"none\"; // hide hint before screenshot capture"),
            "submitPendingSelection must hide the toolbar hint so it is not captured for top-of-viewport selections"
        );
    }

    #[test]
    fn reads_pointer_lock_requests_only_from_their_own_scheme() {
        let at = |s: &str| super::pointer_lock_request(&Url::parse(s).unwrap());
        assert_eq!(at("lotus-preview-lock://on"), Some(true));
        assert_eq!(at("lotus-preview-lock://off"), Some(false));
        assert_eq!(at("lotus-preview-lock://maybe"), None);
        assert_eq!(at("https://on.example"), None);
    }

    #[test]
    fn pointer_lock_script_is_valid_javascript() {
        let path = std::env::temp_dir().join("lotus-preview-pointer-lock-check.js");
        fs::write(&path, super::POINTER_LOCK_SCRIPT).unwrap();
        let output = Command::new("node")
            .arg("--check")
            .arg(&path)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn annotation_script_is_valid_javascript() {
        let script = embedded_browser_annotation_script();
        let path = std::env::temp_dir().join("lotus-browser-annotation-script-check.js");
        fs::write(&path, script).unwrap();

        let output = Command::new("node")
            .arg("--check")
            .arg(&path)
            .output()
            .unwrap();

        assert!(
            output.status.success(),
            "annotation script failed JavaScript syntax check:\n{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr),
        );
    }
}
