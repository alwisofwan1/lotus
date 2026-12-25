//! The pick overlay of a Canvas browser, and what it sends back. Chat and Code have Design Mode
//! (`design`).

use tauri::Url;

use super::BROWSER_ANNOTATION_SCHEME;

const ANNOTATION_SCRIPT: &str = include_str!("../browser_preview_annotation.js");

pub(crate) fn parse_annotation_navigation_payload(url: &Url) -> Option<String> {
    if url.scheme() != BROWSER_ANNOTATION_SCHEME {
        return None;
    }

    let action = url.host_str().unwrap_or_default();
    if action == "cancel" {
        return Some(r#"{"action":"cancel"}"#.to_string());
    }

    if action != "selected" {
        return None;
    }

    url.query_pairs()
        .find_map(|(key, value)| (key == "payload").then(|| value.into_owned()))
}

pub(crate) fn annotation_script(terminal_id: &str) -> String {
    let terminal_id = serde_json::to_string(terminal_id).unwrap_or_else(|_| "null".into());
    ANNOTATION_SCRIPT.replacen("__TERMINAL_ID__", &terminal_id, 1)
}
