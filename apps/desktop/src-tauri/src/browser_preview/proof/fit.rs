//! "After" laid out like "before": the Preview may have been resized in between, and a page of another
//! width wraps anew, so nothing would line up. For the reading, the page takes the earlier size, unseen,
//! under a still of what the human sees. The zoom stays the earlier one too: zooming to fit the box
//! changes the looks (WebKit's smallest font size, rounded margins; measured 2026-12-23).

/// The page's size in its own pixels: the width without a scroll bar, and the window's height; and the page zoom.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
pub struct PageSize {
    pub width: f64,
    pub height: f64,
    pub zoom: f64,
    /// All sizes side by side: tell what does not fit at this size, not every element.
    #[serde(default)]
    pub check: bool,
    /// A Board page beside the one built from it: every part one can see, not every element.
    #[serde(default)]
    pub parts: bool,
    /// The picture without the white WebKit puts under a page.
    #[serde(default)]
    pub clear: bool,
    /// With `parts`: as if the mouse is on every part.
    #[serde(default)]
    pub hover: bool,
}

/// The view's width and height that give the page `want`. `bar`: the scroll bar, which does not zoom.
#[cfg(any(target_os = "macos", test))]
fn view_size(want: PageSize, bar: f64) -> Option<(f64, f64)> {
    let (width, height) = (want.width * want.zoom + bar, want.height * want.zoom);
    let sane = |px: f64| (50.0..=10000.0).contains(&px);
    (sane(width) && sane(height) && (0.1..=5.0).contains(&want.zoom)).then_some((width, height))
}

#[cfg(target_os = "macos")]
pub use mac::{fit, put_back, wait_for_images};

#[cfg(target_os = "macos")]
mod mac {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSImage, NSImageView, NSWindowOrderingMode};
    use objc2_foundation::{NSError, NSRect, NSSize, NSString};
    use objc2_web_kit::WKWebView;
    use tauri::{Runtime, Webview};
    use tokio::sync::oneshot;

    use super::{view_size, PageSize};

    const STEP: Duration = Duration::from_secs(2);
    const TICK: Duration = Duration::from_millis(20);
    /// The page's own answer to a new size (a resize handler, a chart).
    const SETTLE: Duration = Duration::from_millis(120);

    struct Was {
        frame: NSRect,
        zoom: f64,
        /// The frame given for the reading: another one means Lotus moved the browser meanwhile.
        fitted: NSRect,
        still: Option<Retained<NSImageView>>,
    }
    thread_local! {
        /// Main thread only: the views cannot leave it.
        static WAS: RefCell<HashMap<String, Was>> = RefCell::new(HashMap::new());
        static STILLS: RefCell<HashMap<String, Retained<NSImageView>>> = RefCell::new(HashMap::new());
    }

    /// Runs on the main thread with the live view, and waits for what it sends.
    async fn on_view<R: Runtime, T: Send + 'static>(
        webview: &Webview<R>,
        act: impl FnOnce(Retained<WKWebView>, oneshot::Sender<T>) + Send + 'static,
    ) -> Option<T> {
        let (tx, rx) = oneshot::channel();
        webview
            .with_webview(move |platform| {
                // SAFETY: on macOS `inner()` is the live WKWebView owned by this webview.
                if let Some(view) = unsafe { Retained::retain(platform.inner() as *mut WKWebView) } {
                    act(view, tx);
                }
            })
            .ok()?;
        tokio::time::timeout(STEP, rx).await.ok()?.ok()
    }

    /// What `script` gives as text.
    async fn ask<R: Runtime>(webview: &Webview<R>, script: &'static str) -> Option<String> {
        on_view(webview, move |view, tx: oneshot::Sender<Option<String>>| {
            let tx = std::cell::Cell::new(Some(tx));
            let done = RcBlock::new(move |value: *mut AnyObject, _: *mut NSError| {
                // SAFETY: WebKit hands the handler a live object or null.
                let text = unsafe { value.as_ref() }.and_then(|it| it.downcast_ref::<NSString>()).map(|it| it.to_string());
                if let Some(tx) = tx.take() {
                    let _ = tx.send(text);
                }
            });
            unsafe { view.evaluateJavaScript_completionHandler(&NSString::from_str(script), Some(&done)) };
        })
        .await?
    }

    /// `[width without the bar, window width, window height, scroll x, scroll y]`
    async fn measure<R: Runtime>(webview: &Webview<R>) -> Option<[f64; 5]> {
        let text = ask(webview, "JSON.stringify([document.documentElement.clientWidth, innerWidth, innerHeight, scrollX, scrollY])").await?;
        serde_json::from_str(&text).ok()
    }

    /// The picture shows the whole page, so pictures further down that wait for a scroll load now.
    pub async fn wait_for_images<R: Runtime>(webview: &Webview<R>) {
        const ASK: &str = "document.querySelectorAll('img[loading=lazy]').forEach((img) => { img.loading = 'eager'; });\
            Array.from(document.images).every((img) => img.complete) ? 'yes' : 'no'";
        let there = async {
            while ask(webview, ASK).await.as_deref() == Some("no") {
                tokio::time::sleep(TICK * 4).await;
            }
        };
        // A slow picture stays white.
        let _ = tokio::time::timeout(Duration::from_millis(1500), there).await;
    }

    async fn wait_for_width<R: Runtime>(webview: &Webview<R>, width: f64) -> bool {
        let there = async {
            while !measure(webview).await.is_some_and(|now| (now[0] - width).abs() <= 1.0) {
                tokio::time::sleep(TICK).await;
            }
        };
        // A page that hangs, or that cannot be this wide: go on without it.
        tokio::time::timeout(Duration::from_secs(1), there).await.is_ok()
    }

    /// Gives the page the size it had; `None` when it cannot take it. The answer goes to [`put_back`].
    pub async fn fit<R: Runtime>(webview: &Webview<R>, want: PageSize) -> Option<[f64; 5]> {
        let now = measure(webview).await?;
        // The still first, so the change under it is never seen. No still (it is not on screen): no matter.
        let label = webview.label().to_string();
        let _ = on_view(webview, move |view, tx: oneshot::Sender<()>| {
            if view.frame().origin.x <= crate::browser_preview::lifecycle::PARKED_AT / 2.0 {
                return;
            }
            let tx = std::cell::Cell::new(Some(tx));
            let below = view.clone();
            let done = RcBlock::new(move |image: *mut NSImage, _: *mut NSError| {
                // Too late: nobody would take the still away again.
                let Some(tx) = tx.take().filter(|tx| !tx.is_closed()) else { return };
                // SAFETY: a live image or null; the handler runs on the main thread.
                if let (Some(image), Some(mtm), Some(parent)) = (unsafe { image.as_ref() }, MainThreadMarker::new(), unsafe { below.superview() }) {
                    let still = NSImageView::imageViewWithImage(image, mtm);
                    still.setFrame(below.frame());
                    parent.addSubview_positioned_relativeTo(&still, NSWindowOrderingMode::Above, Some(&below));
                    STILLS.with_borrow_mut(|all| all.insert(label.clone(), still));
                }
                let _ = tx.send(());
            });
            unsafe { view.takeSnapshotWithConfiguration_completionHandler(None, &done) };
        })
        .await;

        let label = webview.label().to_string();
        let fitted = on_view(webview, move |view, tx| {
            let still = STILLS.with_borrow_mut(|all| all.remove(&label));
            let (frame, zoom) = (view.frame(), unsafe { view.pageZoom() });
            let bar = ((now[1] - now[0]) * zoom).max(0.0).round();
            let Some((width, height)) = view_size(want, bar) else {
                if let Some(still) = still {
                    still.removeFromSuperview();
                }
                let _ = tx.send(false);
                return;
            };
            let fitted = NSRect::new(frame.origin, NSSize::new(width, height));
            // Unseen: the earlier size may reach over Lotus itself.
            view.setAlphaValue(0.0);
            unsafe { view.setPageZoom(want.zoom) };
            view.setFrame(fitted);
            WAS.with_borrow_mut(|all| all.insert(label, Was { frame, zoom, fitted: view.frame(), still }));
            let _ = tx.send(true);
        })
        .await;
        if fitted == Some(false) {
            return None;
        }
        if wait_for_width(webview, want.width).await {
            tokio::time::sleep(SETTLE).await;
        }
        Some(now)
    }

    /// The size, zoom and scroll place it had before [`fit`]; the still goes last.
    pub async fn put_back<R: Runtime>(webview: &Webview<R>, was: [f64; 5]) {
        let label = webview.label().to_string();
        let moved = on_view(webview, move |view, tx| {
            let moved = WAS.with_borrow(|all| {
                all.get(&label).map(|was| {
                    let moved = view.frame() != was.fitted;
                    if !moved {
                        view.setFrame(was.frame);
                    }
                    unsafe { view.setPageZoom(was.zoom) };
                    moved
                })
            });
            let _ = tx.send(moved.unwrap_or(false));
        })
        .await;
        if moved == Some(false) {
            wait_for_width(webview, was[0]).await;
        }
        let _ = webview.eval(format!("scrollTo({{left:{},top:{},behavior:'instant'}});", was[3], was[4]));
        tokio::time::sleep(SETTLE).await;
        let label = webview.label().to_string();
        let _ = on_view(webview, move |view, tx| {
            view.setAlphaValue(1.0);
            if let Some(still) = WAS.with_borrow_mut(|all| all.remove(&label)).and_then(|was| was.still) {
                still.removeFromSuperview();
            }
            let _ = tx.send(());
        })
        .await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_view_takes_the_earlier_size_and_no_odd_one() {
        let want = PageSize { width: 800.0, height: 600.0, zoom: 0.5, check: false, parts: false, clear: false, hover: false };
        assert_eq!(view_size(want, 0.0), Some((400.0, 300.0)));
        // The scroll bar keeps its width.
        assert_eq!(view_size(want, 16.0), Some((416.0, 300.0)));
        assert_eq!(view_size(PageSize { width: f64::NAN, ..want }, 0.0), None);
        assert_eq!(view_size(PageSize { height: 90000.0, ..want }, 0.0), None);
        assert_eq!(view_size(PageSize { zoom: 0.0, ..want }, 0.0), None);
    }
}
