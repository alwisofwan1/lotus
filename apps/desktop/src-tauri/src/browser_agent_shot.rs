//! `lotus_browser_screenshot` (Lotus Task #376): the agent SEES the page in the browser next to it,
//! where a snapshot only reads its text — a broken layout, a wrong colour, two boxes on top of
//! each other. The whole view, or one element by its snapshot `ref`.
//!
//! The picture is taken natively (`canvas_browser_screenshot::capture_webview_png`), so the page
//! runs no code for it, and kept as a PNG under the Lotus state dir, one folder per chat or pane,
//! for 14 days: the chat transcript shows it as a thumbnail from that file.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use axum::http::StatusCode;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};

use crate::browser_agent::{admit, page_call, page_script, Admitted, Refused};
use crate::browser_agent_nav::Status;
use crate::browser_agent_policy::Need;
use crate::browser_page_rpc::PageRpc;
use crate::browser_targets::Reader;
use crate::canvas_browser_screenshot::{capture_webview_png, crop_png_to_region, resolve_screenshot_timeout, CanvasBrowserScreenshotCropRect};

/// The folder under the Lotus state dir.
const DIR: &str = "browser-screenshots";
/// Pictures older than this are deleted when the next one is saved.
const KEEP: Duration = Duration::from_secs(14 * 24 * 60 * 60);
/// The longest side the agent gets. A Retina view is ~2900 px wide; a model scales larger images
/// down anyway, and the base64 costs context. The file keeps the same size, so what the human
/// opens is what the agent saw.
const MAX_SIDE: u32 = 1600;
/// How long a scroll to the element has to draw before the picture.
const SCROLL_SETTLE: Duration = Duration::from_millis(150);
/// How long the page has to say where the element is.
pub(crate) const RECT_BUDGET: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotRequest {
    #[serde(default)]
    pub target: Option<String>,
    /// One element, by its ref from the last snapshot; the whole view without it.
    #[serde(default, rename = "ref")]
    pub element: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

pub async fn screenshot<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    owner: &str,
    req: ShotRequest,
) -> Result<Value, Refused> {
    let element = req.element.as_deref().map(str::trim).filter(|r| !r.is_empty()).map(str::to_string);
    let Admitted { label, webview, page, agent } = admit(app, reader, pane_name, req.target.as_deref(), Need::Read).await?;
    let _status = Status::start(app, &label, &agent, "taking a screenshot");
    let crop = match &element {
        Some(element) => Some(element_rect(app, &webview, element).await?),
        None => None,
    };
    let png = capture_webview_png(&webview, resolve_screenshot_timeout(req.timeout_ms))
        .await
        .map_err(|err| (StatusCode::SERVICE_UNAVAILABLE, format!("Could not take the screenshot: {err}")))?;
    let png = match &crop {
        Some(rect) => crop_png_to_region(&png, rect).map_err(|err| (StatusCode::UNPROCESSABLE_ENTITY, err.to_string()))?,
        None => png,
    };
    let (png, width, height) = fit(&png, MAX_SIDE).map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, err))?;
    let folder = crate::paths::lotus_state_dir().join(DIR).join(folder_name(owner));
    let path = save(&folder, &png).map_err(|err| (StatusCode::INTERNAL_SERVER_ERROR, format!("Could not save the screenshot: {err}")))?;
    sweep(&crate::paths::lotus_state_dir().join(DIR), KEEP, SystemTime::now());
    use base64::Engine;
    Ok(json!({
        "ok": true,
        "target": label,
        "url": page.to_string(),
        "ref": element,
        "path": path.to_string_lossy(),
        "width": width,
        "height": height,
        "imageBase64": base64::engine::general_purpose::STANDARD.encode(&png),
    }))
}

/// Where the element is in the view, after it is scrolled into it.
async fn element_rect<R: Runtime>(app: &AppHandle<R>, webview: &tauri::Webview<R>, element: &str) -> Result<CanvasBrowserScreenshotCropRect, Refused> {
    let element_json = serde_json::to_string(element).unwrap_or_default();
    let rpc = app
        .try_state::<PageRpc>()
        .map(|rpc| rpc.inner().clone())
        .ok_or_else(|| (StatusCode::SERVICE_UNAVAILABLE, "Page replies are not set up.".to_string()))?;
    let reply = page_call(webview, &rpc, RECT_BUDGET, |id| {
        let request = serde_json::to_string(id).unwrap_or_default();
        page_script(
            id,
            &format!(
                "(() => {{ const base = {{ action: \"action-result\", requestId: {request} }}; \
                 const found = globalThis.__lotusInspect.resolveRef({element_json}); \
                 if (found.error) return {{ ...base, ok: false, error: found.error }}; \
                 found.el.scrollIntoView({{ block: \"center\", inline: \"nearest\" }}); \
                 const b = found.el.getBoundingClientRect(); \
                 return {{ ...base, ok: true, rect: {{ x: b.left, y: b.top, width: b.width, height: b.height, viewportWidth: innerWidth, viewportHeight: innerHeight }} }}; }})()"
            ),
        )
    })
    .await?;
    if let Some(error) = reply.get("error").and_then(Value::as_str) {
        return Err((StatusCode::CONFLICT, error.to_string()));
    }
    let rect: CanvasBrowserScreenshotCropRect = reply
        .get("rect")
        .cloned()
        .and_then(|rect| serde_json::from_value(rect).ok())
        .ok_or((StatusCode::BAD_GATEWAY, "The page did not say where the element is.".to_string()))?;
    if rect.width < 1.0 || rect.height < 1.0 {
        return Err((StatusCode::CONFLICT, format!("Element {element} has no size on screen: it is hidden.")));
    }
    tokio::time::sleep(SCROLL_SETTLE).await;
    Ok(rect)
}

/// The PNG at most `max` px on its longest side, and its size.
fn fit(png: &[u8], max: u32) -> Result<(Vec<u8>, u32, u32), String> {
    use image::GenericImageView;
    let img = image::load_from_memory(png).map_err(|e| format!("Could not read the screenshot: {e}"))?;
    let (w, h) = img.dimensions();
    if w.max(h) <= max {
        return Ok((png.to_vec(), w, h));
    }
    let small = img.resize(max, max, image::imageops::FilterType::Triangle);
    let (sw, sh) = small.dimensions();
    let mut out = Vec::new();
    small
        .write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
        .map_err(|e| format!("Could not shrink the screenshot: {e}"))?;
    Ok((out, sw, sh))
}

/// A chat id or pane id as a folder name: nothing that walks out of `browser-screenshots`.
fn folder_name(owner: &str) -> String {
    let clean: String = owner.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').take(80).collect();
    if clean.is_empty() { "unknown".into() } else { clean }
}

fn save(folder: &Path, png: &[u8]) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(folder)?;
    let millis = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let id = uuid::Uuid::new_v4().simple().to_string();
    let path = folder.join(format!("{millis}-{}.png", &id[..8]));
    std::fs::write(&path, png)?;
    Ok(path)
}

/// Deletes pictures older than `keep`, then folders left empty.
fn sweep(root: &Path, keep: Duration, now: SystemTime) {
    let Ok(folders) = std::fs::read_dir(root) else { return };
    for folder in folders.flatten().map(|e| e.path()).filter(|p| p.is_dir()) {
        let Ok(files) = std::fs::read_dir(&folder) else { continue };
        for file in files.flatten() {
            let old = file
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|at| now.duration_since(at).ok())
                .is_some_and(|age| age > keep);
            if old && file.path().extension().is_some_and(|e| e == "png") {
                let _ = std::fs::remove_file(file.path());
            }
        }
        let _ = std::fs::remove_dir(&folder); // only succeeds when empty
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::new();
        image::DynamicImage::new_rgb8(w, h).write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png).unwrap();
        out
    }

    #[test]
    fn a_large_view_is_shrunk_to_the_longest_side_and_a_small_one_is_kept() {
        let (_, w, h) = fit(&png(3200, 2000), 1600).unwrap();
        assert_eq!((w, h), (1600, 1000));
        let small = png(800, 600);
        let (same, w, h) = fit(&small, 1600).unwrap();
        assert_eq!((w, h), (800, 600));
        assert_eq!(same, small);
    }

    #[test]
    fn an_owner_never_names_a_folder_outside_the_screenshots() {
        assert_eq!(folder_name("d87c21bb-e528-4ab0"), "d87c21bb-e528-4ab0");
        assert_eq!(folder_name("../../etc"), "etc");
        assert_eq!(folder_name("/"), "unknown");
    }

    #[test]
    fn saves_then_sweeps_only_what_is_older_than_two_weeks() {
        let root = std::env::temp_dir().join(format!("lotus-shot-test-{}", uuid::Uuid::new_v4()));
        let path = save(&root.join("chat-a"), &png(4, 4)).unwrap();
        assert!(path.exists());
        sweep(&root, KEEP, SystemTime::now());
        assert!(path.exists(), "a fresh picture stays");
        sweep(&root, KEEP, SystemTime::now() + KEEP + Duration::from_secs(60));
        assert!(!path.exists(), "a picture past 14 days goes");
        assert!(!root.join("chat-a").exists(), "and its empty folder too");
        let _ = std::fs::remove_dir_all(&root);
    }
}
