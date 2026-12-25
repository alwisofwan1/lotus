use super::address::reachability;
use super::{
    annotation_script, embedded_browser_preview_label, loopback_refuses, normalize_browser_preview_url,
    parse_annotation_navigation_payload, BrowserPreviewBounds,
};
use std::{fs, process::Command};
use tauri::Url;

#[test]
fn preview_zoom_is_clamped_and_defaults_to_one() {
    assert_eq!(super::clamp_preview_zoom(f64::NAN), 1.0);
    assert_eq!(super::clamp_preview_zoom(0.0), 1.0);
    assert_eq!(super::clamp_preview_zoom(0.1), super::MIN_PREVIEW_ZOOM);
    assert_eq!(super::clamp_preview_zoom(9.0), super::MAX_PREVIEW_ZOOM);
    assert_eq!(super::clamp_preview_zoom(0.66), 0.66);
}

/// The page's IPC channel for a pick (the one that carries its pictures) is granted by URL
/// pattern, and `http://*` matches only the default port: every dev server and every local
/// file (served on the API port) was refused, so only the URL-scheme channel got through.
#[test]
fn annotation_capability_admits_pages_on_any_port() {
    use std::str::FromStr;
    use tauri::utils::acl::RemoteUrlPattern;
    let capability: serde_json::Value =
        serde_json::from_str(include_str!("../../capabilities/browser-preview-annotation.json")).unwrap();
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
    let script = annotation_script("node-1");

    assert!(script.contains("emit_canvas_browser_annotation"));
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
    let script = annotation_script("node-1");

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
    let script = annotation_script("node-1");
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
    let script = annotation_script("node-1");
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
