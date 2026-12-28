//! Find on page in a Preview or Code pane browser (⌘F, Lotus Task #373). The search runs in the
//! page (`scripts/browser/preview-find.js`) and answers through the same reply channel as an
//! agent's read (`browser_page_rpc`).

use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, Window};

use crate::AppError;

const FIND_JS: &str = include_str!("../../scripts/browser/preview-find.js");

/// A long page takes a moment to walk; a search that takes longer than this is dropped.
const FIND_BUDGET: Duration = Duration::from_millis(1500);

/// The longest query sent into the page.
const MAX_QUERY_CHARS: usize = 200;

/// ⌘F (Ctrl+F off macOS) pressed while the page has the keyboard: the page cannot reach the
/// app's own key handler, so it says so through the navigation hook, which cancels the load.
/// ⌥⌘I (Ctrl+Shift+I off macOS) asks for the Web Inspector the same way. `code`, not `key`:
/// ⌥ turns the I into another character on a Mac. Ctrl+Tab goes to the app too; only the human's
/// own (`isTrusted`), so an agent working in a page cannot switch what is on screen.
pub(crate) const FIND_KEY_SCRIPT: &str = "(function(){try{if(window.top!==window)return;\
document.addEventListener('keydown',function(e){\
if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&!e.altKey&&(e.key==='f'||e.key==='F')){\
e.preventDefault();e.stopPropagation();location.href='lotus-browser-annotation://find';return;}\
if(e.code==='KeyI'&&((e.metaKey&&e.altKey&&!e.ctrlKey)||(e.ctrlKey&&e.shiftKey&&!e.metaKey&&!e.altKey))){\
e.preventDefault();e.stopPropagation();location.href='lotus-browser-annotation://inspect';return;}\
if(e.key==='Tab'&&e.ctrlKey&&!e.metaKey&&!e.altKey&&e.isTrusted){\
e.preventDefault();e.stopPropagation();location.href='lotus-browser-annotation://tab/'+(e.shiftKey?'back':'on');return;}\
var mac=/Mac|iP(hone|ad|od)/.test(navigator.platform||'');\
if((mac?e.metaKey:e.ctrlKey)&&!e.altKey){\
var z=(e.key==='='||e.key==='+'||e.code==='NumpadAdd')?'in':(e.key==='-'||e.key==='_'||e.code==='NumpadSubtract')?'out':(e.key==='0'||e.code==='Numpad0')?'reset':null;\
if(z){e.preventDefault();e.stopPropagation();location.href='lotus-browser-annotation://zoom/'+z;}}},true);\
}catch(e){}})();";

/// The event the app gets for ⌘+ / ⌘− / ⌘0 in the page: `{ "label", "step": 1 | -1 | 0 }`.
/// The page has the keyboard, so Lotus's own ⌘+ (Interface size) never sees these.
pub const BROWSER_ZOOM_KEY_EVENT: &str = "browser-preview-zoom-key";

/// The event the app gets for Ctrl+Tab in the page: `{ "shift": bool }`.
pub const BROWSER_TAB_KEY_EVENT: &str = "browser-preview-tab-key";

/// The event the app gets when the page asks for Find: `{ "label": <webview label> }`.
pub const BROWSER_FIND_KEY_EVENT: &str = "browser-preview-find-key";

pub(crate) const FIND_CLEAR_SCRIPT: &str = "globalThis.__lotusFind && globalThis.__lotusFind.clear();";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FindResult {
    pub count: u32,
    /// The current match, from 0; -1 when there is none.
    pub index: i32,
    /// The page has more matches than are counted.
    pub capped: bool,
}

/// True for the address the page's ⌘F handler goes to.
pub(crate) fn is_find_key(url: &tauri::Url) -> bool {
    url.scheme() == crate::browser_preview::BROWSER_ANNOTATION_SCHEME && url.host_str() == Some("find")
}

/// True for the address the page's ⌥⌘I handler goes to.
pub(crate) fn is_inspect_key(url: &tauri::Url) -> bool {
    url.scheme() == crate::browser_preview::BROWSER_ANNOTATION_SCHEME && url.host_str() == Some("inspect")
}

/// The step the page's ⌘+ / ⌘− / ⌘0 handler asks for: 1 in, -1 out, 0 back to 100%.
pub(crate) fn zoom_key(url: &tauri::Url) -> Option<i8> {
    if url.scheme() != crate::browser_preview::BROWSER_ANNOTATION_SCHEME || url.host_str() != Some("zoom") {
        return None;
    }
    match url.path() {
        "/in" => Some(1),
        "/out" => Some(-1),
        "/reset" => Some(0),
        _ => None,
    }
}

/// Whether Shift was held, for the address the page's Ctrl+Tab handler goes to.
pub(crate) fn tab_key(url: &tauri::Url) -> Option<bool> {
    if url.scheme() != crate::browser_preview::BROWSER_ANNOTATION_SCHEME || url.host_str() != Some("tab") {
        return None;
    }
    match url.path() {
        "/on" => Some(false),
        "/back" => Some(true),
        _ => None,
    }
}

fn trimmed_query(query: &str) -> String {
    query.chars().take(MAX_QUERY_CHARS).collect()
}

pub(crate) fn find_script(request_id: &str, query: &str, step: i32) -> String {
    let request = serde_json::to_string(request_id).unwrap_or_else(|_| "\"unknown\"".into());
    let query = serde_json::to_string(&trimmed_query(query)).unwrap_or_else(|_| "\"\"".into());
    let step = step.signum();
    let call = crate::canvas_browser_snapshot::exfiltrate_call(
        &format!("Object.assign({{ action: \"find\", requestId: {request} }}, globalThis.__lotusFind.run({query}, {step}))"),
        &request,
    );
    format!("{FIND_JS}\n;(() => {{\n  {call}\n}})();")
}

pub(crate) fn find_from_payload(raw: &str, request_id: &str) -> Option<FindResult> {
    let value = serde_json::from_str::<Value>(raw).ok()?;
    if value.get("action")?.as_str()? != "find" || value.get("requestId")?.as_str()? != request_id {
        return None;
    }
    Some(FindResult {
        count: value.get("count").and_then(Value::as_u64).unwrap_or(0).min(u32::MAX as u64) as u32,
        index: value.get("index").and_then(Value::as_i64).unwrap_or(-1).clamp(-1, i32::MAX as i64) as i32,
        capped: value.get("capped").and_then(Value::as_bool).unwrap_or(false),
    })
}

/// Searches the slot's page. `step` 0 starts (or repeats) a search, 1 / -1 moves to the next /
/// previous match.
pub async fn find<R: Runtime>(
    app: &AppHandle<R>,
    window: &Window<R>,
    slot: Option<&str>,
    query: &str,
    step: i32,
) -> Result<FindResult, AppError> {
    let webview = crate::browser_preview::get_embedded_browser_preview(app, window, slot)
        .ok_or_else(|| AppError::Other("The preview browser is not open.".into()))?;
    let rpc = app
        .try_state::<crate::browser_page_rpc::PageRpc>()
        .map(|rpc| rpc.inner().clone())
        .ok_or_else(|| AppError::Other("Page replies are not set up.".into()))?;
    let call = rpc.call(webview.label());
    let id = call.id().to_string();
    webview
        .eval(find_script(&id, query, step))
        .map_err(|err| AppError::Other(err.to_string()))?;
    call.reply(FIND_BUDGET)
        .await
        .and_then(|payload| find_from_payload(&payload, &id))
        .ok_or_else(|| AppError::Other("The page did not answer the search.".into()))
}

/// Removes the page's find marks.
pub fn clear<R: Runtime>(app: &AppHandle<R>, window: &Window<R>, slot: Option<&str>) -> Result<(), AppError> {
    let Some(webview) = crate::browser_preview::get_embedded_browser_preview(app, window, slot) else {
        return Ok(());
    };
    webview.eval(FIND_CLEAR_SCRIPT).map_err(|err| AppError::Other(err.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_script_carries_the_query_as_a_json_string() {
        let script = find_script("req-1", "a\"b</script>", 3);
        assert!(script.contains(r#"globalThis.__lotusFind.run("a\"b</script>", 1)"#));
        assert!(script.contains(r#"requestId: "req-1""#));
    }

    #[test]
    fn a_long_query_is_cut() {
        assert_eq!(trimmed_query(&"x".repeat(500)).chars().count(), MAX_QUERY_CHARS);
    }

    #[test]
    fn reads_only_its_own_find_reply() {
        let raw = r#"{"action":"find","requestId":"r1","count":3,"index":1,"capped":false}"#;
        assert_eq!(find_from_payload(raw, "r1"), Some(FindResult { count: 3, index: 1, capped: false }));
        assert_eq!(find_from_payload(raw, "r2"), None);
        assert_eq!(find_from_payload(r#"{"action":"search","requestId":"r1"}"#, "r1"), None);
    }

    fn assert_valid_javascript(name: &str, source: &str) {
        let path = std::env::temp_dir().join(format!("lotus-{name}-check.js"));
        std::fs::write(&path, source).unwrap();
        let output = std::process::Command::new("node").arg("--check").arg(&path).output().unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    }

    #[test]
    fn the_scripts_are_valid_javascript() {
        assert_valid_javascript("find-key", FIND_KEY_SCRIPT);
        assert_valid_javascript("find-run", &find_script("r1", "x", 0));
        assert_valid_javascript("find-clear", FIND_CLEAR_SCRIPT);
    }

    #[test]
    fn knows_the_find_key_address() {
        assert!(is_find_key(&tauri::Url::parse("lotus-browser-annotation://find").unwrap()));
        assert!(!is_find_key(&tauri::Url::parse("lotus-browser-annotation://selected?payload=x").unwrap()));
        assert!(!is_find_key(&tauri::Url::parse("https://find.example.com").unwrap()));
        assert!(is_inspect_key(&tauri::Url::parse("lotus-browser-annotation://inspect").unwrap()));
        assert!(!is_inspect_key(&tauri::Url::parse("lotus-browser-annotation://find").unwrap()));
        assert!(!is_inspect_key(&tauri::Url::parse("https://inspect.example.com").unwrap()));
        let zoom = |u: &str| zoom_key(&tauri::Url::parse(u).unwrap());
        assert_eq!(zoom("lotus-browser-annotation://zoom/in"), Some(1));
        assert_eq!(zoom("lotus-browser-annotation://zoom/out"), Some(-1));
        assert_eq!(zoom("lotus-browser-annotation://zoom/reset"), Some(0));
        assert_eq!(zoom("lotus-browser-annotation://zoom/sideways"), None);
        assert_eq!(zoom("https://zoom.example.com/in"), None);
        let tab = |u: &str| tab_key(&tauri::Url::parse(u).unwrap());
        assert_eq!(tab("lotus-browser-annotation://tab/on"), Some(false));
        assert_eq!(tab("lotus-browser-annotation://tab/back"), Some(true));
        assert_eq!(tab("lotus-browser-annotation://tab"), None);
        assert_eq!(tab("https://tab.example.com/on"), None);
    }
}
