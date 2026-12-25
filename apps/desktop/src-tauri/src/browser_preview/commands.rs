//! What the bar of a Lotus Browser asks for: its page opens, shows, hides and closes.

use tauri::{AppHandle, Manager, Window};

use super::{any_file, embedded_browser_preview_slot_label, AppError, BrowserPreview, BrowserPreviewBounds};
use crate::browser_pages::{make_room, pages, BrowserPages, PageId, PageView};

/// Remembers whose browser `slot` is, and returns its label.
pub(crate) fn know(app: &AppHandle, window: &Window, slot: Option<&str>, page: Option<PageId>) -> String {
    if let Some(slot) = slot {
        crate::browser_pages::know(app, window.label(), slot, page);
    }
    embedded_browser_preview_slot_label(window.label(), slot)
}

#[tauri::command]
pub fn browser_preview_open(
    app: AppHandle,
    window: Window,
    slot: Option<String>,
    page: Option<PageId>,
    url: String,
    bounds: BrowserPreviewBounds,
    root: Option<String>,
) -> Result<BrowserPreview, AppError> {
    let label = know(&app, &window, slot.as_deref(), page);
    // The human's own address: any file. An agent's was checked against its folder before.
    // Where agents are free, only what the terminal's folder holds: they read any page there.
    let free = crate::browser_pages::place_of(&app, &label).is_some_and(crate::browser_pages::Place::agents_are_free);
    let files = if free { any_file::Files::Inside(root.as_deref()) } else { any_file::Files::Anywhere(root.as_deref()) };
    let opened = super::open_embedded_browser_preview(&app, &window, slot.as_deref(), &url, bounds, files)?;
    if let Some(pages) = pages(&app) {
        pages.shown(&label);
    }
    Ok(opened)
}

#[tauri::command]
pub fn browser_preview_close(app: AppHandle, window: Window, slot: Option<String>) -> Result<(), AppError> {
    super::close_embedded_browser_preview(&app, &window, slot.as_deref())
}

/// False when there is no page to show or hide: it was closed to save memory meanwhile.
#[tauri::command]
pub fn browser_preview_set_visible(app: AppHandle, window: Window, slot: Option<String>, visible: bool) -> Result<bool, AppError> {
    let label = embedded_browser_preview_slot_label(window.label(), slot.as_deref());
    if app.get_webview(&label).is_none() {
        return Ok(false);
    }
    super::set_embedded_browser_preview_visible(&app, &window, slot.as_deref(), visible)?;
    if visible {
        if let Some(pages) = pages(&app) {
            pages.shown(&label);
        }
        make_room(&app, &label);
    }
    Ok(true)
}

/// Its place is on screen, or an agent works there: the page is not one to close for memory.
#[tauri::command]
pub fn browser_preview_hold(pages: tauri::State<'_, BrowserPages>, window: Window, slot: String, on: bool) {
    pages.hold(&embedded_browser_preview_slot_label(window.label(), Some(&slot)), on);
}

/// Every browser of this window, for a UI that starts again while they live on.
#[tauri::command]
pub fn browser_preview_pages(pages: tauri::State<'_, BrowserPages>, window: Window) -> Vec<PageView> {
    pages.snapshot(window.label())
}
