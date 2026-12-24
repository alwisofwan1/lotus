//! A small picture of a page, for the steps of an agent (`browser_agent::steps`). The agent waits
//! for it, so WebKit scales it down itself and it is written as a JPEG, not as a full-size PNG.

use std::time::Duration;

use tauri::Runtime;

use crate::error::AppError;

/// `width`: in points. `lossless`: a PNG, for [`paint_over`]; a JPEG otherwise.
#[cfg(target_os = "macos")]
pub async fn capture_small<R: Runtime>(webview: &tauri::Webview<R>, width: f64, lossless: bool, timeout: Duration) -> Result<Vec<u8>, AppError> {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSImage;
    use objc2_foundation::{NSError, NSNumber};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<Vec<u8>, String>>();
    webview
        .with_webview(move |platform| {
            // SAFETY: on macOS `inner()` is the live WKWebView owned by this webview.
            let wk_ptr = platform.inner() as *mut WKWebView;
            let (Some(wk), Some(mtm)) = (unsafe { wk_ptr.as_ref() }, MainThreadMarker::new()) else {
                let _ = tx.send(Err("no page to picture".into()));
                return;
            };
            let config = unsafe { WKSnapshotConfiguration::new(mtm) };
            unsafe {
                config.setAfterScreenUpdates(true);
                config.setSnapshotWidth(Some(&NSNumber::new_f64(width)));
            }
            let sender = std::cell::Cell::new(Some(tx));
            let handler = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
                let Some(tx) = sender.take() else { return };
                let _ = tx.send(match unsafe { image.as_ref() } {
                    Some(image) => encode(image, lossless),
                    None => Err("takeSnapshot returned no image".into()),
                });
            });
            unsafe { wk.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler) };
        })
        .map_err(|err| AppError::Other(err.to_string()))?;
    match tokio::time::timeout(timeout, rx).await {
        Ok(Ok(picture)) => picture.map_err(AppError::Other),
        Ok(Err(_)) => Err(AppError::Other("the page closed".into())),
        Err(_) => Err(AppError::Other(format!("not drawn in {}ms", timeout.as_millis()))),
    }
}

#[cfg(target_os = "macos")]
fn encode(image: &objc2_app_kit::NSImage, lossless: bool) -> Result<Vec<u8>, String> {
    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImageCompressionFactor};
    use objc2_foundation::{NSDictionary, NSNumber, NSString};

    autoreleasepool(|_| {
        let tiff = image.TIFFRepresentation().ok_or("no image data")?;
        let bitmap = NSBitmapImageRep::imageRepWithData(&tiff).ok_or("no bitmap")?;
        let quality = NSNumber::new_f64(0.78);
        let quality: &AnyObject = &quality;
        let (kind, properties) = if lossless {
            (NSBitmapImageFileType::PNG, NSDictionary::<NSString, AnyObject>::new())
        } else {
            (NSBitmapImageFileType::JPEG, NSDictionary::from_slices(&[unsafe { NSImageCompressionFactor }], &[quality]))
        };
        let bytes = unsafe { bitmap.representationUsingType_properties(kind, &properties) }.ok_or("could not write the picture")?;
        Ok(bytes.to_vec())
    })
}

#[cfg(not(target_os = "macos"))]
pub async fn capture_small<R: Runtime>(_webview: &tauri::Webview<R>, _width: f64, _lossless: bool, _timeout: Duration) -> Result<Vec<u8>, AppError> {
    Err(AppError::Other("Pictures of a page are only supported on macOS.".into()))
}

/// The picture with `boxes` (x, y, width, height in parts of it) filled in: nothing under them is kept.
pub fn paint_over(png: &[u8], boxes: &[(f64, f64, f64, f64)]) -> Result<Vec<u8>, String> {
    let mut image = image::load_from_memory(png).map_err(|err| err.to_string())?.to_rgba8();
    let (width, height) = image.dimensions();
    for (x, y, w, h) in boxes {
        let at = |part: f64, side: u32| (part.clamp(0.0, 1.0) * f64::from(side)) as u32;
        let (right, bottom) = ((at(x + w, width) + 2).min(width), (at(y + h, height) + 2).min(height));
        for py in at(*y, height).saturating_sub(1)..bottom {
            for px in at(*x, width).saturating_sub(1)..right {
                image.put_pixel(px, py, image::Rgba([120, 116, 110, 255]));
            }
        }
    }
    let mut out = std::io::Cursor::new(Vec::new());
    image.write_to(&mut out, image::ImageFormat::Png).map_err(|err| err.to_string())?;
    Ok(out.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_under_a_box_is_kept() {
        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbaImage::from_pixel(100, 50, image::Rgba([1, 2, 3, 255])).write_to(&mut png, image::ImageFormat::Png).unwrap();
        let out = image::load_from_memory(&paint_over(&png.into_inner(), &[(0.5, 0.5, 0.9, 0.2)]).unwrap()).unwrap().to_rgba8();
        assert_eq!(out.get_pixel(10, 10).0, [1, 2, 3, 255]);
        for (x, y) in [(50, 25), (99, 34), (75, 30)] {
            assert_eq!(out.get_pixel(x, y).0, [120, 116, 110, 255], "{x},{y}");
        }
    }
}
