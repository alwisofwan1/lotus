//! A picture of one part of the app's own window, for the Space Focus minimize chip and its flight.
//!
//! WHY native: a Canvas pane is a terminal (DOM renderer), a React agent view or a note, and the engine has no
//! cheap "copy this element"; drawing the pane's text instead gave a dark, empty-looking chip. `takeSnapshot` on
//! the main WKWebView with a `rect` copies exactly what is on screen, in one native call, without touching the
//! page. A native child webview (a Browser Node's page) is a separate view and is NOT in this picture.
//!
//! With `browser_id` (a page's slot) it pictures that native page instead (full viewport, PNG): the main
//! window's snapshot shows only the black hole the page sits over. Bytes only, never a file on disk.
//!
//! The rect is in the WKWebView's view coordinates: window points, top-left origin. The page runs at the UI zoom
//! (page zoom), so the caller converts its DOM rect with `toWindowRect` first.

use tauri::{Manager, Runtime, Webview};

use crate::error::AppError;

#[derive(Debug, Clone, Copy, serde::Deserialize)]
pub struct PaneSnapshotRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Capture `rect` of the calling webview as a JPEG, or with `browser_id` the page of that slot as a PNG.
/// Errors after `timeout_ms` (the caller falls back to a drawn picture, so a slow capture never holds a minimize).
#[tauri::command]
pub async fn capture_pane_snapshot<R: Runtime>(
    webview: Webview<R>,
    rect: PaneSnapshotRect,
    timeout_ms: Option<u64>,
    browser_id: Option<String>,
) -> Result<tauri::ipc::Response, AppError> {
    if let Some(id) = browser_id {
        let timeout = std::time::Duration::from_millis(timeout_ms.unwrap_or(400).clamp(50, 2000));
        let label = crate::browser_preview::embedded_browser_preview_slot_label(webview.window().label(), Some(&id));
        let page = webview.app_handle().get_webview(&label).ok_or_else(|| AppError::Other("That page is not open.".into()))?;
        if crate::browser_preview::targets(&page).is_parked(&label) {
            return Err(AppError::Other("That page is not on screen.".into()));
        }
        return super::capture_webview_png(&page, timeout).await.map(tauri::ipc::Response::new);
    }
    if rect.width < 1.0 || rect.height < 1.0 {
        return Err(AppError::Other("Pane snapshot rect is empty.".into()));
    }
    let timeout = std::time::Duration::from_millis(timeout_ms.unwrap_or(400).clamp(50, 2000));
    capture(&webview, rect, timeout).await.map(tauri::ipc::Response::new)
}

#[cfg(target_os = "macos")]
async fn capture<R: Runtime>(webview: &Webview<R>, rect: PaneSnapshotRect, timeout: std::time::Duration) -> Result<Vec<u8>, AppError> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSImage;
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::NSError;
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<Vec<u8>, String>>();
    webview
        .with_webview(move |platform| {
            // SAFETY: on macOS `inner()` is the live WKWebView owned by this webview.
            let Some(wk) = (unsafe { (platform.inner() as *mut WKWebView).as_ref() }) else {
                let _ = tx.send(Err("null WKWebView handle".into()));
                return;
            };
            let Some(mtm) = MainThreadMarker::new() else {
                let _ = tx.send(Err("with_webview did not run on the main thread".into()));
                return;
            };
            let config = unsafe { WKSnapshotConfiguration::new(mtm) };
            unsafe {
                config.setRect(CGRect::new(CGPoint::new(rect.x, rect.y), CGSize::new(rect.width, rect.height)));
                // What is on screen now: the caller hides the pane right after this call.
                config.setAfterScreenUpdates(false);
            }
            let sender = std::cell::Cell::new(Some(tx));
            let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                let Some(tx) = sender.take() else { return };
                let result = match unsafe { image.as_ref() } {
                    Some(img) => jpeg_from_ns_image(img),
                    None => Err(unsafe { error.as_ref() }
                        .map(|err| err.localizedDescription().to_string())
                        .unwrap_or_else(|| "takeSnapshot returned no image".into())),
                };
                let _ = tx.send(result);
            });
            unsafe { wk.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler) };
        })
        .map_err(|e| AppError::Other(format!("Failed to dispatch the pane snapshot: {e}")))?;

    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(Ok(bytes))) => Ok(bytes),
        Ok(Ok(Err(message))) => Err(AppError::Other(format!("Pane snapshot failed: {message}"))),
        Ok(Err(_)) => Err(AppError::Other("Pane snapshot channel closed.".into())),
        Err(_) => Err(AppError::Other(format!("Pane snapshot timed out after {}ms.", timeout.as_millis()))),
    }
}

/// Encode an `NSImage` to JPEG (fast, and a pane picture has no transparency to keep).
#[cfg(target_os = "macos")]
fn jpeg_from_ns_image(image: &objc2_app_kit::NSImage) -> Result<Vec<u8>, String> {
    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep};
    use objc2_foundation::{NSData, NSDictionary, NSString};

    autoreleasepool(|_| {
        let tiff = image.TIFFRepresentation().ok_or("NSImage has no TIFF representation")?;
        let bitmap = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("Failed to build NSBitmapImageRep")?;
        let properties: objc2::rc::Retained<NSDictionary<NSString, AnyObject>> = NSDictionary::new();
        let jpeg: objc2::rc::Retained<NSData> =
            unsafe { bitmap.representationUsingType_properties(NSBitmapImageFileType::JPEG, &properties) }
                .ok_or("Failed to encode JPEG from bitmap")?;
        Ok(jpeg.to_vec())
    })
}

#[cfg(not(target_os = "macos"))]
async fn capture<R: Runtime>(_webview: &Webview<R>, _rect: PaneSnapshotRect, _timeout: std::time::Duration) -> Result<Vec<u8>, AppError> {
    Err(AppError::Other("Pane snapshots are only supported on macOS.".into()))
}
