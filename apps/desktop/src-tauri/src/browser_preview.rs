//! The Lotus Browser engine, one for Chat, Code and Canvas: an embedded webview per slot, its bar's
//! commands, and capture. How the places differ is in `browser_pages::Place`. Labels start
//! `lotus-browser-embed-`; the capability glob, the injected scripts and the reply scheme
//! `lotus-browser-annotation://` must change together with them.
mod address;
pub(crate) mod any_file;
pub(crate) mod commands;
pub(crate) mod design;
mod inspector;
pub(crate) mod lifecycle;
pub(crate) mod proof;
pub(crate) mod said;
#[cfg(test)]
mod tests;

pub use address::{browser_preview_reachable, normalize_browser_preview_url};
#[cfg(test)]
use address::loopback_refuses;
pub use inspector::inspect_embedded_browser_preview;
use inspector::open_page_inspector;

use crate::browser_pages::{make_room, pages};
use crate::browser_targets::{BrowserTargetRegistry, Jar};
use crate::AppError;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Runtime, Url, Webview,
    WebviewBuilder, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
};

pub const BROWSER_PREVIEW_WINDOW_LABEL: &str = "lotus-browser-window";
pub const BROWSER_PREVIEW_EMBED_LABEL_PREFIX: &str = "lotus-browser-embed";

/// Preview's own cookie and storage jar, apart from the app's default one that the pages on a
/// Canvas use: a login made in Preview is not handed to an agent. One jar for every
/// Preview, so a login is made once. Fixed forever: a new value logs everyone out.
/// macOS 14+ only; wry falls back to the default jar on older macOS, Windows and Linux.
pub const BROWSER_PREVIEW_DATA_STORE: [u8; 16] = [
    0xB3, 0x9D, 0xAE, 0x22, 0xA7, 0x34, 0x42, 0x3B, 0xA1, 0xEC, 0x86, 0x78, 0x0F, 0x51, 0x7D, 0xE8,
];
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
    files: any_file::Files<'_>,
) -> Result<BrowserPreview, AppError> {
    validate_browser_preview_bounds(bounds)?;
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    let (url, url_string) = if crate::canvas_browser_local_files::is_file_url(value) {
        any_file::serve_local_file(app, &label, value, files)?
    } else {
        // Whether a local server listens yet is asked first, off the main thread
        // (`browser_preview_reachable`): this command runs on it, and that probe blocks.
        let url = normalize_browser_preview_url(value)?;
        let display = url.to_string();
        (url, display)
    };

    if let (Some(pages), Some(slot)) = (pages(app), slot) {
        pages.know(window.label(), slot, None);
    }
    if let Some(webview) = app.get_webview(&label) {
        note_sent(app, &label, value);
        navigate_existing_embedded_browser_preview(&webview, url, bounds)?;
        unpark_embedded_browser_preview(&webview)?;
        return Ok(BrowserPreview {
            label,
            url: url_string,
            reused: true,
            reachable: true,
        });
    }

    // Whose logins it gets is its place's; a page nobody said the place of is the human's.
    let jar = crate::browser_pages::place_of(app, &label).map_or(Jar::User, crate::browser_pages::Place::jar);
    let annotation_app = app.clone();
    let annotation_window_label = window.label().to_string();
    let annotation_webview_label = label.clone();
    let lock_window = window.clone();
    let mut builder = with_jar(WebviewBuilder::new(&label, WebviewUrl::External(url.clone())), jar)
        .initialization_script(POINTER_LOCK_SCRIPT)
        // The page's own alert/confirm/prompt reach the bar (#374); see browser_dialog.
        .initialization_script(lifecycle::dialog_script(lifecycle::Kind::Preview))
        .initialization_script(crate::browser_find::FIND_KEY_SCRIPT)
        // The page's name for the address (#373), from the page itself.
        .initialization_script(said::title_script())
        // Console and network entries for an agent the human lets read this page (step 7).
        .initialization_script(crate::canvas_browser_snapshot::collector_init_script())
        // Downloads go to the Downloads folder; the bar shows them (#374).
        .on_download(crate::browser_download::handler())
        .on_page_load(|webview, payload| {
            let started = matches!(payload.event(), tauri::webview::PageLoadEvent::Started);
            if started {
                targets(&webview).page_committed(webview.label());
                crate::browser_dialog::page_left(&webview);
                crate::browser_agent::page_started(&webview);
            }
            crate::browser_read::page_committed(&webview, payload.url());
            let file = any_file::file_address(webview.app_handle(), payload.url());
            if let Some(pages) = pages(&webview) {
                pages.loaded(webview.label(), payload.url(), file.clone());
            }
            let _ = webview.emit_to(
                webview.window().label(),
                BROWSER_PREVIEW_LOAD_EVENT,
                serde_json::json!({ "label": webview.label(), "phase": if started { "started" } else { "finished" }, "url": payload.url().as_str(), "file": file }),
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
            if let Some(shift) = crate::browser_find::tab_key(url) {
                // The keyboard leaves the page: what comes next is typed into another project or pane.
                if let Some(main) = annotation_app.get_webview(&annotation_window_label) {
                    let _ = main.set_focus();
                }
                let _ = annotation_app.emit_to(
                    &annotation_window_label,
                    crate::browser_find::BROWSER_TAB_KEY_EVENT,
                    serde_json::json!({ "shift": shift }),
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
            if let Some(payload) = said::parse_annotation_navigation_payload(url) {
                if let Some(title) = said::title_said(&payload) {
                    if let Some(pages) = pages(&annotation_app) {
                        pages.titled(&annotation_webview_label, &title);
                    }
                    let _ = annotation_app.emit_to(
                        &annotation_window_label,
                        BROWSER_PREVIEW_TITLE_EVENT,
                        serde_json::json!({ "label": annotation_webview_label, "title": title }),
                    );
                    return false;
                }
                // A page's answer to an agent's read (step 7), for the request that waits for it.
                let Some(payload) = design::deliver_reply(&annotation_app, &annotation_webview_label, payload) else {
                    return false;
                };
                if let Err(why) = design::deliver_design(&annotation_app, &annotation_window_label, &annotation_webview_label, payload) {
                    eprintln!("[Preview] dropped notes from {annotation_webview_label}: {why}");
                }
                return false;
            }

            true
        });
    if let Some(user_agent) = crate::browser_page_guard::safari_user_agent() {
        builder = builder.user_agent(user_agent);
    }
    // Written down first: a local page can load before `add_child` answers.
    if let Some(pages) = pages(app) {
        pages.sent(&label, value);
    }
    let webview = window
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(|err| {
            if let Some(pages) = pages(app) {
                pages.closed(&label);
            }
            AppError::Other(err.to_string())
        })?;
    lifecycle::guard(&webview, lifecycle::Kind::Preview);
    targets(app).opened(&label, bounds, url);
    make_room(app, &label);

    Ok(BrowserPreview {
        label,
        url: url_string,
        reused: false,
        reachable: true,
    })
}

/// `label` has a page on its way to `asked`: written down, and room made for it.
pub(crate) fn note_sent<R: Runtime>(app: &AppHandle<R>, label: &str, asked: &str) {
    if let Some(pages) = pages(app) {
        pages.sent(label, asked);
    }
    make_room(app, label);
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
/// A Canvas zoomed far out shows its pages that small.
pub const MIN_PREVIEW_ZOOM: f64 = 0.05;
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

    if visible { unpark_embedded_browser_preview(&webview) } else { lifecycle::park(&webview) }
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
    set_pointer_lock(window, false);
    let label = embedded_browser_preview_slot_label(window.label(), slot);
    if let Some(pages) = pages(app) {
        pages.closed(&label);
    }
    lifecycle::close(app, &label, get_embedded_browser_preview(app, window, slot))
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

    let mut builder = WebviewWindowBuilder::new(
        app,
        BROWSER_PREVIEW_WINDOW_LABEL,
        WebviewUrl::External(url),
    )
    .title("Lotus Browser")
    .data_store_identifier(BROWSER_PREVIEW_DATA_STORE)
    .inner_size(1200.0, 820.0)
    .min_inner_size(720.0, 480.0)
    .initialization_script(lifecycle::dialog_script(lifecycle::Kind::Window))
    .on_download(crate::browser_download::handler());
    if let Some(user_agent) = crate::browser_page_guard::safari_user_agent() {
        builder = builder.user_agent(user_agent);
    }
    let window = builder.build().map_err(|err| AppError::Other(err.to_string()))?;
    lifecycle::guard(window.as_ref(), lifecycle::Kind::Window);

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

fn unpark_embedded_browser_preview<R: Runtime>(webview: &Webview<R>) -> Result<(), AppError> {
    if let Some(bounds) = targets(webview).unpark(webview.label()) {
        apply_embedded_browser_preview_bounds(webview, bounds)?;
    }
    lifecycle::keyboard::unpark(webview);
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

/// Smaller than this there is no page to see; a Canvas zoomed out comes near it.
const MIN_SIDE: f64 = 8.0;

fn validate_browser_preview_bounds(bounds: BrowserPreviewBounds) -> Result<(), AppError> {
    if bounds.width < MIN_SIDE || bounds.height < MIN_SIDE {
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
