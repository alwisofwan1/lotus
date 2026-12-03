//! Downloads from a Preview or Code pane browser (Lotus Task #374). Without a handler WebKit
//! cancelled every download without a word; now a file goes to the Downloads folder with no
//! question, as Chrome and Safari do by default, and the bar shows a chip: the name while it
//! saves, then "Show", which reveals the file in Finder.
//!
//! wry picks the destination (Downloads, with "name (1).ext" when the name is taken). On macOS the
//! finished event carries no path, so the path from the start is kept by URL until it ends.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::json;
use tauri::webview::DownloadEvent;
use tauri::{Emitter, Manager, Runtime, Webview};

/// To the browser's window: `{ label, id, name, phase: "started" | "finished" | "failed" }`.
pub const DOWNLOAD_EVENT: &str = "browser-preview-download";

/// Finished downloads by id, so "Show" can reveal only a file Lotus saved itself.
#[derive(Default)]
pub struct SavedDownloads(Mutex<HashMap<String, PathBuf>>);

impl SavedDownloads {
    fn keep(&self, id: &str, path: PathBuf) {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), path);
    }

    pub fn path(&self, id: &str) -> Option<PathBuf> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).get(id).cloned()
    }
}

/// The file name the chip shows.
fn shown_name(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "download".into())
}

/// The `on_download` hook for one browser: every download is let through to the folder wry chose.
pub fn handler<R: Runtime>() -> impl Fn(Webview<R>, DownloadEvent<'_>) -> bool + Send + Sync + 'static {
    // Downloads under way in this browser: URL → (id, where it is saved).
    let running: Arc<Mutex<HashMap<String, (String, PathBuf)>>> = Arc::default();
    move |webview, event| {
        let tell = |id: &str, name: &str, phase: &str| {
            let _ = webview.emit_to(
                webview.window().label(),
                DOWNLOAD_EVENT,
                json!({ "label": webview.label(), "id": id, "name": name, "phase": phase }),
            );
        };
        match event {
            DownloadEvent::Requested { url, destination } => {
                let id = uuid::Uuid::new_v4().to_string();
                tell(&id, &shown_name(destination), "started");
                running.lock().unwrap_or_else(|e| e.into_inner()).insert(url.to_string(), (id, destination.clone()));
            }
            DownloadEvent::Finished { url, success, .. } => {
                let Some((id, path)) = running.lock().unwrap_or_else(|e| e.into_inner()).remove(url.as_str()) else {
                    return true;
                };
                if success {
                    webview.app_handle().state::<SavedDownloads>().keep(&id, path.clone());
                }
                tell(&id, &shown_name(&path), if success { "finished" } else { "failed" });
            }
            _ => {}
        }
        true
    }
}

/// True for a `Content-Disposition` that asks to save the file: `attachment`, any case, with or
/// without a file name after it.
pub(crate) fn is_attachment(disposition: &str) -> bool {
    let kind = disposition.split(';').next().unwrap_or("").trim();
    kind.eq_ignore_ascii_case("attachment")
}

/// Saves a page's `Content-Disposition: attachment` response, as Chrome and Safari do. wry only
/// downloads what WebKit cannot show, so a JSON or CSV export opened as text in the page. Only
/// this browser is changed; the app's own UI keeps wry's answer.
pub fn save_attachments<R: Runtime>(webview: &Webview<R>) {
    #[cfg(target_os = "macos")]
    {
        let result = webview.with_webview(|platform| {
            macos::watch(platform.inner() as *mut objc2::runtime::AnyObject);
        });
        if let Err(err) = result {
            eprintln!("[Browser] could not watch for attachments: {err}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
}

/// Forgets a closing WKWebView, so a new one at the same address is not changed by mistake.
#[cfg(target_os = "macos")]
pub(crate) fn forget(wk: *mut objc2::runtime::AnyObject) {
    macos::forget(wk);
}

#[cfg(target_os = "macos")]
mod macos {
    use block2::Block;
    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
    use objc2::{ffi, msg_send, sel};
    use objc2_foundation::NSString;
    use std::collections::HashSet;
    use std::sync::{Mutex, OnceLock};

    /// `WKNavigationResponsePolicy`: Cancel = 0, Allow = 1, Download = 2.
    const DOWNLOAD: isize = 2;

    type ResponseImp = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut AnyObject, *mut Block<dyn Fn(isize)>);

    fn watched() -> &'static Mutex<HashSet<usize>> {
        static WATCHED: OnceLock<Mutex<HashSet<usize>>> = OnceLock::new();
        WATCHED.get_or_init(Default::default)
    }

    static ORIGINAL: OnceLock<Option<Imp>> = OnceLock::new();

    /// The main frame's response says `attachment`.
    unsafe fn wants_saving(response: *mut AnyObject) -> bool {
        if response.is_null() {
            return false;
        }
        let main: Bool = unsafe { msg_send![response, isForMainFrame] };
        if !main.as_bool() {
            return false;
        }
        let http: *mut AnyObject = unsafe { msg_send![response, response] };
        let Some(class) = AnyClass::get(c"NSHTTPURLResponse") else { return false };
        if http.is_null() || !unsafe { msg_send![http, isKindOfClass: class] } {
            return false;
        }
        let field = NSString::from_str("Content-Disposition");
        let value: *mut NSString = unsafe { msg_send![http, valueForHTTPHeaderField: &*field] };
        unsafe { value.as_ref() }.is_some_and(|v| super::is_attachment(&v.to_string()))
    }

    unsafe extern "C-unwind" fn decide(
        this: *mut AnyObject,
        cmd: Sel,
        webview: *mut AnyObject,
        response: *mut AnyObject,
        handler: *mut Block<dyn Fn(isize)>,
    ) {
        let ours = watched().lock().map(|set| set.contains(&(webview as usize))).unwrap_or(false);
        if ours && unsafe { wants_saving(response) } {
            if let Some(handler) = unsafe { handler.as_ref() } {
                handler.call((DOWNLOAD,));
            }
            return;
        }
        if let Some(original) = ORIGINAL.get().copied().flatten() {
            // SAFETY: `original` is the IMP this selector had, with this exact signature.
            let original: ResponseImp = unsafe { std::mem::transmute(original) };
            unsafe { original(this, cmd, webview, response, handler) }
        } else if let Some(handler) = unsafe { handler.as_ref() } {
            handler.call((1,));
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
        let delegate: *mut AnyObject = unsafe { msg_send![wk, navigationDelegate] };
        if delegate.is_null() {
            return;
        }
        ORIGINAL.get_or_init(|| unsafe {
            let class = ffi::object_getClass(delegate) as *mut AnyClass;
            let ours: ResponseImp = decide;
            ffi::class_replaceMethod(
                class,
                sel!(webView:decidePolicyForNavigationResponse:decisionHandler:),
                std::mem::transmute::<ResponseImp, Imp>(ours),
                c"v@:@@@?".as_ptr(),
            )
        });
    }

    pub(super) fn forget(wk: *mut AnyObject) {
        if let Ok(mut set) = watched().lock() {
            set.remove(&(wk as usize));
        }
    }
}

/// "Show": the saved file, selected in Finder (Explorer on Windows).
pub fn show(saved: &SavedDownloads, id: &str) -> Result<(), String> {
    let path = saved.path(id).ok_or_else(|| "That download is not known.".to_string())?;
    if !path.exists() {
        return Err(format!("{} is no longer in its folder.", shown_name(&path)));
    }
    crate::codecanvas_note_assets::reveal_path(&path, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_only_a_file_lotus_saved() {
        let saved = SavedDownloads::default();
        assert!(show(&saved, "nope").is_err());
        saved.keep("a", PathBuf::from("/nowhere/report.pdf"));
        assert_eq!(saved.path("a"), Some(PathBuf::from("/nowhere/report.pdf")));
        assert!(show(&saved, "a").unwrap_err().contains("report.pdf"));
    }

    #[test]
    fn knows_an_attachment() {
        assert!(is_attachment("attachment; filename=report.csv"));
        assert!(is_attachment("Attachment"));
        assert!(!is_attachment("inline; filename=report.pdf"));
        assert!(!is_attachment(""));
    }

    #[test]
    fn names_the_file() {
        assert_eq!(shown_name(Path::new("/Users/x/Downloads/report (1).pdf")), "report (1).pdf");
    }
}
