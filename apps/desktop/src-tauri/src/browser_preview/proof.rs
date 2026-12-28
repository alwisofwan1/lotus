//! Before / after: a page as data and as pictures of its whole length.
//!
//! The page part is `scripts/browser/page-proof.js`. The picture is WebKit's own PDF of the page:
//! `takeSnapshot` paints only the part on screen (the rest of a larger rect stays white, measured
//! 2026-12-23), and scrolling the human's page to stitch one together would be seen. The PDF is sharp
//! at any size and an `<img>` in the webview draws it. A PDF page ends at 14400 units and an `<img>`
//! shows only the first one, so a longer page is asked for in parts.

mod fit;
pub use fit::PageSize;

use tauri::{AppHandle, Runtime, Window};

#[cfg(target_os = "macos")]
use super::get_embedded_browser_preview;
use crate::AppError;

/// Page data and picture together; a page of large photos is left without a proof.
#[cfg(any(target_os = "macos", test))]
const MAX_PROOF_BYTES: usize = 48 * 1024 * 1024;

#[cfg(any(target_os = "macos", test))]
const SCRIPT: &str = concat!(
    include_str!("../../../scripts/browser/design-describe.js"),
    "\n",
    include_str!("../../../scripts/browser/page-fits.js"),
    "\n",
    include_str!("../../../scripts/browser/page-parts.js"),
    "\n",
    include_str!("../../../scripts/browser/page-hover.js"),
    "\n",
    include_str!("../../../scripts/browser/page-proof.js"),
);

/// The longest page a PDF can hold.
#[cfg(any(target_os = "macos", test))]
const PART: f64 = 14400.0;
#[cfg(any(target_os = "macos", test))]
const MAX_PARTS: usize = 8;

/// Where each picture starts and how large it is, `(top, width, height)`, from the page's own size.
/// `zoom`: the page counts in its own pixels, the picture in the view's.
#[cfg(any(target_os = "macos", test))]
fn parts(page: &[u8], zoom: f64) -> Option<Vec<(f64, f64, f64)>> {
    let page: serde_json::Value = serde_json::from_slice(page).ok()?;
    let size = |name: &str| page.get(name)?.as_f64().map(|px| (px * zoom).max(1.0));
    let (width, height) = (size("width")?, size("height")?);
    let count = (height / PART).ceil() as usize;
    (count <= MAX_PARTS).then(|| {
        (0..count).map(|i| i as f64 * PART).map(|top| (top, width, (height - top).min(PART))).collect()
    })
}

/// `{…}` with the page zoom in it.
#[cfg(any(target_os = "macos", test))]
fn with_zoom(page: Vec<u8>, zoom: f64) -> Vec<u8> {
    match page.strip_prefix(b"{") {
        Some(rest) => [format!("{{\"zoom\":{zoom},").as_bytes(), rest].concat(),
        None => page,
    }
}

/// The page as JSON, then each PDF from the top down (none when no picture was asked for). Each one
/// comes after its length in 4 bytes.
#[cfg(any(target_os = "macos", test))]
fn pack(page: &[u8], pdfs: &[Vec<u8>]) -> Result<Vec<u8>, AppError> {
    let all = || std::iter::once(page).chain(pdfs.iter().map(Vec::as_slice));
    let total: usize = all().map(|part| 4 + part.len()).sum();
    if total > MAX_PROOF_BYTES {
        return Err(AppError::Other("This page is too large to compare.".into()));
    }
    let mut out = Vec::with_capacity(total);
    for part in all() {
        out.extend_from_slice(&(part.len() as u32).to_le_bytes());
        out.extend_from_slice(part);
    }
    Ok(out)
}

#[cfg(any(target_os = "macos", test))]
fn read_call(marks: &[Vec<String>], check: bool, parts: bool, hover: bool) -> Result<String, AppError> {
    let marks = serde_json::to_string(marks).map_err(|err| AppError::Other(err.to_string()))?;
    Ok(format!("{SCRIPT}\nglobalThis.__lotusProof.read({marks}, {check}, {parts}, {hover});"))
}

/// Reads the page without anything Lotus drew on it. `marks`: the selectors of each note's elements.
/// `size`: lay the page out at this size for the reading, and put it back after.
#[cfg(target_os = "macos")]
pub async fn read_page<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    marks: &[Vec<String>],
    picture: bool,
    size: Option<PageSize>,
) -> Result<Vec<u8>, AppError> {
    /// One at a time: a second reading must not see the size of the first.
    static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    let webview = get_embedded_browser_preview(app, window, slot)
        .ok_or_else(|| AppError::Other("The preview browser is not open.".into()))?;
    let _turn = TURN.lock().await;
    let check = size.is_some_and(|size| size.check);
    let parts = size.is_some_and(|size| size.parts);
    let clear = size.is_some_and(|size| size.clear);
    let hover = size.is_some_and(|size| size.hover);
    if clear && !knows_clear() {
        return Err(AppError::Other("Taking the paper away needs macOS 14 or newer.".into()));
    }
    if check || parts {
        // The human looks at the pictures, so the page is hidden, and a hidden page lays out late.
        super::lifecycle::wake(&webview);
    }
    let script = read_call(marks, check, parts, hover)?;
    let was = match size {
        Some(size) => fit::fit(&webview, size).await,
        None => None,
    };
    if check || parts {
        fit::wait_for_images(&webview).await;
    }
    let answer = read_now(&webview, picture, clear, script).await;
    if let Some(was) = was {
        fit::put_back(&webview, was).await;
    }
    answer
}

/// `allowTransparentBackground` came with macOS 14; asking an older one for it would end Lotus.
#[cfg(target_os = "macos")]
fn knows_clear() -> bool {
    use objc2::ClassType;
    objc2_web_kit::WKPDFConfiguration::class().instance_method(objc2::sel!(setAllowTransparentBackground:)).is_some()
}

#[cfg(target_os = "macos")]
async fn read_now<R: Runtime>(webview: &tauri::Webview<R>, picture: bool, clear: bool, script: String) -> Result<Vec<u8>, AppError> {
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSData, NSError, NSPoint, NSRect, NSSize, NSString};
    use objc2_web_kit::{WKPDFConfiguration, WKWebView};

    const BUDGET: Duration = Duration::from_secs(8);
    type Answer = Result<(Vec<u8>, Vec<Vec<u8>>), String>;

    let (tx, rx) = tokio::sync::oneshot::channel::<Answer>();

    let said = |error: *mut NSError, otherwise: &str| {
        // SAFETY: WebKit hands the handler a live error or null.
        unsafe { error.as_ref() }.map_or_else(|| otherwise.to_string(), |err| err.localizedDescription().to_string())
    };
    webview
        .with_webview(move |platform| {
            // SAFETY: on macOS `inner()` is the live WKWebView owned by this webview; both handlers
            // run on the main thread, and the retained copy keeps it alive until they have.
            let Some(wk) = (unsafe { objc2::rc::Retained::retain(platform.inner() as *mut WKWebView) }) else {
                let _ = tx.send(Err("null WKWebView handle".into()));
                return;
            };
            let sender = std::rc::Rc::new(std::cell::Cell::new(Some(tx)));
            let view = wk.clone();
            let on_page = RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
                let page = unsafe { result.as_ref() }.and_then(|value| value.downcast_ref::<NSString>()).map(|text| text.to_string().into_bytes());
                let answer = |answer: Answer, sender: &std::cell::Cell<Option<tokio::sync::oneshot::Sender<Answer>>>| {
                    if let Some(tx) = sender.take() {
                        let _ = tx.send(answer);
                    }
                };
                let put_back = |view: &WKWebView| unsafe {
                    view.evaluateJavaScript_completionHandler(&NSString::from_str("globalThis.__lotusProof?.done();"), None);
                };
                // The page cannot tell its own zoom.
                let page = page.map(|page| with_zoom(page, unsafe { view.pageZoom() }));
                let Some(page) = page else { return answer(Err(said(error, "The page gave no answer.")), &sender) };
                let Some(mtm) = MainThreadMarker::new().filter(|_| picture) else {
                    put_back(&view);
                    return answer(Ok((page, Vec::new())), &sender);
                };
                let Some(parts) = parts(&page, unsafe { view.pageZoom() }) else {
                    put_back(&view);
                    return answer(Err("This page is too long to compare.".into()), &sender);
                };
                // All asked for at once: the page has no time to change between two of them.
                let page = std::rc::Rc::new(std::cell::Cell::new(page));
                let drawn = std::rc::Rc::new(std::cell::RefCell::new(vec![None::<Vec<u8>>; parts.len()]));
                for (i, (top, width, height)) in parts.into_iter().enumerate() {
                    let (after, sender, page, drawn) = (view.clone(), sender.clone(), page.clone(), drawn.clone());
                    let on_pdf = RcBlock::new(move |data: *mut NSData, error: *mut NSError| {
                        let Some(pdf) = (unsafe { data.as_ref() }) else {
                            put_back(&after);
                            return answer(Err(said(error, "The page could not be drawn.")), &sender);
                        };
                        let mut drawn = drawn.borrow_mut();
                        drawn[i] = Some(pdf.to_vec());
                        if drawn.iter().all(Option::is_some) {
                            put_back(&after);
                            answer(Ok((page.take(), drawn.drain(..).flatten().collect())), &sender);
                        }
                    });
                    unsafe {
                        let config = WKPDFConfiguration::new(mtm);
                        config.setRect(NSRect::new(NSPoint::new(0.0, top), NSSize::new(width, height)));
                        if clear {
                            config.setAllowTransparentBackground(true);
                        }
                        view.createPDFWithConfiguration_completionHandler(Some(&config), &on_pdf);
                    }
                }
            });
            unsafe { wk.evaluateJavaScript_completionHandler(&NSString::from_str(&script), Some(&on_page)) };
        })
        .map_err(|err| AppError::Other(err.to_string()))?;

    match tokio::time::timeout(BUDGET, rx).await {
        Ok(Ok(Ok((page, pdfs)))) => pack(&page, &pdfs),
        Ok(Ok(Err(why))) => Err(AppError::Other(why)),
        Ok(Err(_)) => Err(AppError::Other("The page went away before it answered.".into())),
        Err(_) => {
            // A hung page answers later or never; if it does, it must not stay bare.
            let _ = webview.eval("globalThis.__lotusProof?.done();");
            Err(AppError::Other("The page took too long to answer.".into()))
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub async fn read_page<R: Runtime>(
    _app: &AppHandle<R>,
    _window: &Window<R>,
    _slot: Option<&str>,
    _marks: &[Vec<String>],
    _picture: bool,
    _size: Option<PageSize>,
) -> Result<Vec<u8>, AppError> {
    Err(AppError::Other("Before / after needs the Mac app.".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_says_where_each_picture_starts() {
        let out = pack(b"{}", &[b"%PDF".to_vec(), b"%".to_vec()]).unwrap();
        assert_eq!(out, [&[2, 0, 0, 0][..], b"{}", &[4, 0, 0, 0], b"%PDF", &[1, 0, 0, 0], b"%"].concat());
        assert!(pack(&vec![0; MAX_PROOF_BYTES], &[]).is_err());
    }

    #[test]
    fn the_zoom_goes_with_the_page() {
        assert_eq!(with_zoom(br#"{"a":1}"#.to_vec(), 1.5), br#"{"zoom":1.5,"a":1}"#);
    }

    #[test]
    fn a_long_page_is_drawn_in_parts() {
        let page = br#"{"width":800,"height":20000}"#;
        assert_eq!(parts(page, 1.0).unwrap(), [(0.0, 800.0, 14400.0), (14400.0, 800.0, 5600.0)]);
        assert_eq!(parts(page, 0.5).unwrap(), [(0.0, 400.0, 10000.0)]);
        assert!(parts(br#"{"width":800,"height":9000000}"#, 1.0).is_none());
        assert!(parts(b"{}", 1.0).is_none());
    }

    #[test]
    fn selectors_reach_the_page_as_data() {
        let call = read_call(&[vec!["\");alert(1)//".to_string()]], false, true, false).unwrap();
        assert!(call.ends_with(r#"read([["\");alert(1)//"]], false, true, false);"#));
    }
}
