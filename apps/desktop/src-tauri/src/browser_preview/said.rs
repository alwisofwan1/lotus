//! What a page tells Lotus by itself: its name, and its answers to what an agent or the bar asked. Both
//! come as a `lotus-browser-annotation://` address that never loads, or by IPC.

use tauri::Url;

use super::BROWSER_ANNOTATION_SCHEME;

/// Largest answer a page may hand back. The in-page scripts cap their own output far below this; the
/// cap here holds even when the page rewrote them.
pub(crate) const MAX_TOOL_RESULT_BYTES: usize = 4 * 1024 * 1024;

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

/// Tool-result `action` kinds the in-page executor emits (snapshot/search/click…).
/// Payloads carrying one of these go to the request that waits for them; anything else
/// on the exfiltration channel is the human's Design Mode.
pub(crate) fn is_tool_result_payload(raw: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(raw)
        .ok()
        .and_then(|v| v.get("action").and_then(|a| a.as_str()).map(str::to_string))
        .map(|action| {
            matches!(
                action.as_str(),
                "snapshot" | "search" | "action-result" | "logs" | "find" | "selection"
            )
        })
        .unwrap_or(false)
}

pub(crate) fn title_said(raw: &str) -> Option<String> {
    let payload = serde_json::from_str::<serde_json::Value>(raw).ok()?;
    if payload.get("action")?.as_str()? != "canvas-browser-title" {
        return None;
    }
    let title = payload.get("title")?.as_str()?.trim();
    // A page sets any title it likes; a bar shows a line of it.
    (!title.is_empty()).then(|| title.chars().take(300).collect())
}

pub(crate) fn title_script() -> &'static str {
    r#"
(() => {
  let lastTitle = "";
  const emitTitle = () => {
    const title = typeof document.title === "string" ? document.title.trim() : "";
    if (!title || title === lastTitle) return;
    lastTitle = title;
    const payload = encodeURIComponent(JSON.stringify({
      action: "canvas-browser-title",
      title,
    }));
    window.location.href = `lotus-browser-annotation://selected?payload=${payload}`;
  };
  const observeTitle = () => {
    emitTitle();
    const root = document.head || document.documentElement;
    if (!root) return;
    new MutationObserver(emitTitle).observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", observeTitle, { once: true });
  } else {
    observeTitle();
  }
  window.addEventListener("load", emitTitle, { once: true });
})();
"#
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn tool_result_payloads_are_distinguished_from_human_annotations() {
        assert!(is_tool_result_payload(
            r#"{"action":"snapshot","requestId":"r"}"#
        ));
        assert!(is_tool_result_payload(
            r#"{"action":"search","requestId":"r"}"#
        ));
        assert!(is_tool_result_payload(
            r#"{"action":"action-result","requestId":"r"}"#
        ));
        // Human annotation selections and malformed payloads are NOT tool results.
        assert!(!is_tool_result_payload(
            r#"{"action":"selected","label":"hero"}"#
        ));
        // The human's selection read for the composer (#377): a reply, not an annotation.
        assert!(is_tool_result_payload(r#"{"action":"selection","requestId":"r","text":"x"}"#));
        assert!(!is_tool_result_payload(r#"{"action":"error"}"#));
        assert!(!is_tool_result_payload("not json"));
    }

    #[test]
    fn browser_title_payload_is_distinguished_and_trimmed() {
        assert_eq!(
            title_said(
                r#"{"action":"canvas-browser-title","title":"  Ghibli Grove  "}"#
            )
            .as_deref(),
            Some("Ghibli Grove")
        );
        assert!(title_said(
            r#"{"action":"selected","title":"Not a title event"}"#
        )
        .is_none());
        assert!(title_said(
            r#"{"action":"canvas-browser-title","title":"   "}"#
        )
        .is_none());
    }

    #[test]
    fn a_very_long_title_is_cut() {
        let raw = format!(r#"{{"action":"canvas-browser-title","title":"{}"}}"#, "é".repeat(1000));
        assert_eq!(title_said(&raw).unwrap().chars().count(), 300);
    }

    #[test]
    fn browser_title_script_posts_on_load_and_title_changes() {
        let script = title_script();
        assert!(script.contains("lotus-browser-annotation://selected?payload="));
        assert!(script.contains("canvas-browser-title"));
        assert!(script.contains("document.title"));
        assert!(script.contains("DOMContentLoaded"));
        assert!(script.contains("window.addEventListener(\"load\""));
        assert!(script.contains("MutationObserver"));

        let path = std::env::temp_dir().join("canvas-browser-title-script-check.js");
        fs::write(&path, script).unwrap();
        let output = std::process::Command::new("node")
            .arg("--check")
            .arg(&path)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "title script failed JavaScript syntax check:\n{}{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr),
        );
    }
}
