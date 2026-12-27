use super::address::reachability;
use super::{
    embedded_browser_preview_label, loopback_refuses, normalize_browser_preview_url,
     BrowserPreviewBounds,
};
use std::{fs, process::Command};
use tauri::Url;

#[test]
fn preview_zoom_is_clamped_and_defaults_to_one() {
    assert_eq!(super::clamp_preview_zoom(f64::NAN), 1.0);
    assert_eq!(super::clamp_preview_zoom(0.0), 1.0);
    assert_eq!(super::clamp_preview_zoom(0.01), super::MIN_PREVIEW_ZOOM);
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
    // Another test may start `node` right now: until that child runs, it holds a copy of the listener.
    let closed = (0..100).any(|_| loopback_refuses(&at("127.0.0.1")) || { std::thread::sleep(std::time::Duration::from_millis(20)); false });
    assert!(closed);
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
        super::said::parse_annotation_navigation_payload(&url).as_deref(),
        Some(r#"{"url":"https://example.com"}"#)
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
