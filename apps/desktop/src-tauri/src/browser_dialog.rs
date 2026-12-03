//! A page's `alert`, `confirm` and `prompt` in a Preview or Code pane browser (Lotus Task #374).
//! The page waits, as in any browser; the bar becomes the question, and only the human answers.
//! Before this, `alert` did nothing and `confirm` was always false, so a page's "Delete?" could
//! never go ahead.
//!
//! WebKit asks the browser's UI delegate, which is wry's and has no answer for these; Lotus adds
//! one. The dialog plugin's own `alert`/`confirm`, which every webview gets and which opened the
//! app's dialogs, is taken out of these browsers.
//!
//! An agent never answers: its step ends at once with "the page is asking", and its next read
//! or act is refused until the human has answered.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::json;
use tauri::{Emitter, Manager, Runtime, Webview};
use tokio::sync::Notify;

/// To the browser's window: an open dialog (`phase: "open"`, with the fields of [`Dialog`]) or
/// its end (`phase: "closed"`, `{ label, id }`).
pub const DIALOG_EVENT: &str = "browser-preview-dialog";

/// Undoes the dialog plugin's `alert`/`confirm` in a page whose plugin script was not taken out
/// in time (the very first page can commit first): then `alert` returns at once and `confirm` is
/// false, as before #374. Native functions are left alone, so WebKit asks Lotus.
pub(crate) const PLUGIN_DIALOG_FALLBACK_SCRIPT: &str = "(function(){try{\
var n=function(f){try{return /\\[native code\\]/.test(Function.prototype.toString.call(f));}catch(e){return false;}};\
if(!n(window.alert))window.alert=function(){};\
if(!n(window.confirm))window.confirm=function(){return false;};\
}catch(e){}})();";

/// One question a page asks.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Dialog {
    pub id: String,
    pub label: String,
    /// "alert", "confirm" or "prompt".
    pub kind: &'static str,
    pub message: String,
    /// A prompt's starting text.
    pub value: Option<String>,
    /// Who asks: "localhost:3000".
    pub origin: String,
    /// The agent whose step made the page ask, if one did.
    pub agent: Option<String>,
}

/// Open dialogs by browser, and the agent acting in each browser right now.
#[derive(Default)]
pub struct PageDialogs {
    open: Mutex<HashMap<String, Dialog>>,
    signals: Mutex<HashMap<String, Arc<Notify>>>,
    acting: Mutex<HashMap<String, String>>,
}

impl PageDialogs {
    /// The question `label`'s page is asking now.
    pub fn open_on(&self, label: &str) -> Option<Dialog> {
        self.open.lock().unwrap_or_else(|e| e.into_inner()).get(label).cloned()
    }

    /// Wakes when `label`'s page starts asking.
    pub fn signal(&self, label: &str) -> Arc<Notify> {
        self.signals.lock().unwrap_or_else(|e| e.into_inner()).entry(label.to_string()).or_default().clone()
    }

    /// `agent` acts in `label` until the guard is dropped, so a question it causes names it.
    pub fn acting<'a>(&'a self, label: &str, agent: &str) -> Acting<'a> {
        self.acting.lock().unwrap_or_else(|e| e.into_inner()).insert(label.to_string(), agent.to_string());
        Acting { dialogs: self, label: label.to_string() }
    }

    fn opened(&self, mut dialog: Dialog) -> Dialog {
        dialog.agent = self.acting.lock().unwrap_or_else(|e| e.into_inner()).get(&dialog.label).cloned();
        self.open.lock().unwrap_or_else(|e| e.into_inner()).insert(dialog.label.clone(), dialog.clone());
        self.signal(&dialog.label).notify_waiters();
        dialog
    }

    fn closed(&self, label: &str, id: &str) {
        let mut open = self.open.lock().unwrap_or_else(|e| e.into_inner());
        if open.get(label).is_some_and(|d| d.id == id) {
            open.remove(label);
        }
    }
}

pub struct Acting<'a> {
    dialogs: &'a PageDialogs,
    label: String,
}

impl Drop for Acting<'_> {
    fn drop(&mut self) {
        self.dialogs.acting.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.label);
    }
}

/// What an agent is told while the page asks.
pub fn agent_note(dialog: &Dialog) -> String {
    let what = match dialog.kind {
        "alert" => "shows a message",
        "prompt" => "asks for text",
        _ => "asks a question",
    };
    format!(
        "The page {what}: “{}”. Only the human can answer it, in the browser bar. Do not retry; tell the human, then take a new snapshot after they answer.",
        dialog.message.chars().take(300).collect::<String>()
    )
}

/// Something the page or the human did, for the browser's hook.
enum Note {
    Opened(Dialog),
    Closed { id: String },
}

type Hook = Arc<dyn Fn(Note) + Send + Sync>;

/// Answers this browser's dialogs from now on, and takes the dialog plugin's script out of it.
pub fn watch<R: Runtime>(webview: &Webview<R>) {
    let app = webview.app_handle().clone();
    let window = webview.window().label().to_string();
    let label = webview.label().to_string();
    let hook: Hook = Arc::new(move |note| {
        let dialogs = app.state::<PageDialogs>();
        match note {
            Note::Opened(dialog) => {
                let dialog = dialogs.opened(Dialog { label: label.clone(), ..dialog });
                let mut payload = serde_json::to_value(&dialog).unwrap_or_default();
                payload["phase"] = json!("open");
                let _ = app.emit_to(&window, DIALOG_EVENT, payload);
                // The keyboard goes to the bar, where the question is, so ↩ and Esc answer it.
                if let Some(main) = app.get_webview(&window) {
                    let _ = main.set_focus();
                }
            }
            Note::Closed { id } => {
                dialogs.closed(&label, &id);
                let _ = app.emit_to(&window, DIALOG_EVENT, json!({ "label": label, "id": id, "phase": "closed" }));
            }
        }
    });
    #[cfg(target_os = "macos")]
    {
        let result = webview.with_webview(move |platform| {
            macos::watch(platform.inner() as *mut objc2::runtime::AnyObject, hook);
        });
        if let Err(err) = result {
            eprintln!("[Browser] could not watch for page dialogs: {err}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = hook;
}

/// The human's answer to dialog `id`: OK (with a prompt's text) or Cancel. Main thread only.
pub fn answer(id: &str, ok: bool, text: Option<String>) -> bool {
    #[cfg(target_os = "macos")]
    return macos::answer(id, ok, text);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (id, ok, text);
        false
    }
}

/// Ends a closing browser's open dialog (as Cancel) and forgets it. Main thread only.
#[cfg(target_os = "macos")]
pub(crate) fn forget(wk: *mut objc2::runtime::AnyObject) {
    macos::forget(wk);
}

#[cfg(target_os = "macos")]
mod macos {
    use block2::{Block, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Bool, Imp, Sel};
    use objc2::{ffi, msg_send, sel};
    use objc2_foundation::NSString;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};

    use super::{Dialog, Hook, Note};

    fn hooks() -> &'static Mutex<HashMap<usize, Hook>> {
        static HOOKS: OnceLock<Mutex<HashMap<usize, Hook>>> = OnceLock::new();
        HOOKS.get_or_init(Default::default)
    }

    fn hook_of(wk: *mut AnyObject) -> Option<Hook> {
        hooks().lock().ok()?.get(&(wk as usize)).cloned()
    }

    /// How WebKit gets the answer back.
    enum Reply {
        Alert(RcBlock<dyn Fn()>),
        Confirm(RcBlock<dyn Fn(Bool)>),
        Prompt(RcBlock<dyn Fn(*mut NSString)>),
    }

    struct Waiting {
        wk: usize,
        reply: Reply,
    }

    thread_local! {
        /// Dialogs the page waits on, by id. Main thread only: the replies are blocks.
        static WAITING: RefCell<HashMap<String, Waiting>> = RefCell::new(HashMap::new());
    }

    unsafe fn text(value: *mut NSString) -> String {
        unsafe { value.as_ref() }.map(|s| s.to_string()).unwrap_or_default()
    }

    /// "localhost:3000", from the asking frame's security origin.
    unsafe fn origin(frame: *mut AnyObject) -> String {
        if frame.is_null() {
            return String::new();
        }
        unsafe {
            let origin: *mut AnyObject = msg_send![frame, securityOrigin];
            if origin.is_null() {
                return String::new();
            }
            let host = text(msg_send![origin, host]);
            let port: isize = msg_send![origin, port];
            if port > 0 {
                format!("{host}:{port}")
            } else {
                host
            }
        }
    }

    fn ask(wk: *mut AnyObject, hook: Hook, reply: Reply, kind: &'static str, message: String, value: Option<String>, origin: String) {
        let id = uuid::Uuid::new_v4().to_string();
        WAITING.with(|w| w.borrow_mut().insert(id.clone(), Waiting { wk: wk as usize, reply }));
        hook(Note::Opened(Dialog { id, label: String::new(), kind, message, value, origin, agent: None }));
    }

    type AlertImp = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut NSString, *mut AnyObject, *mut Block<dyn Fn()>);
    type ConfirmImp = unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject, *mut NSString, *mut AnyObject, *mut Block<dyn Fn(Bool)>);
    type PromptImp = unsafe extern "C-unwind" fn(
        *mut AnyObject,
        Sel,
        *mut AnyObject,
        *mut NSString,
        *mut NSString,
        *mut AnyObject,
        *mut Block<dyn Fn(*mut NSString)>,
    );

    // Any other webview gets what WebKit does with no answer: alert returns, confirm is false,
    // prompt is null.
    unsafe extern "C-unwind" fn alert(_: *mut AnyObject, _: Sel, wk: *mut AnyObject, message: *mut NSString, frame: *mut AnyObject, handler: *mut Block<dyn Fn()>) {
        let Some(handler) = (unsafe { handler.as_ref() }) else { return };
        match hook_of(wk) {
            Some(hook) => ask(wk, hook, Reply::Alert(handler.copy()), "alert", unsafe { text(message) }, None, unsafe { origin(frame) }),
            None => handler.call(()),
        }
    }

    unsafe extern "C-unwind" fn confirm(
        _: *mut AnyObject,
        _: Sel,
        wk: *mut AnyObject,
        message: *mut NSString,
        frame: *mut AnyObject,
        handler: *mut Block<dyn Fn(Bool)>,
    ) {
        let Some(handler) = (unsafe { handler.as_ref() }) else { return };
        match hook_of(wk) {
            Some(hook) => ask(wk, hook, Reply::Confirm(handler.copy()), "confirm", unsafe { text(message) }, None, unsafe { origin(frame) }),
            None => handler.call((Bool::NO,)),
        }
    }

    unsafe extern "C-unwind" fn prompt(
        _: *mut AnyObject,
        _: Sel,
        wk: *mut AnyObject,
        message: *mut NSString,
        value: *mut NSString,
        frame: *mut AnyObject,
        handler: *mut Block<dyn Fn(*mut NSString)>,
    ) {
        let Some(handler) = (unsafe { handler.as_ref() }) else { return };
        match hook_of(wk) {
            Some(hook) => {
                let start = (!value.is_null()).then(|| unsafe { text(value) });
                ask(wk, hook, Reply::Prompt(handler.copy()), "prompt", unsafe { text(message) }, start, unsafe { origin(frame) })
            }
            None => handler.call((std::ptr::null_mut(),)),
        }
    }

    static INSTALLED: OnceLock<()> = OnceLock::new();

    /// Adds the three answers to wry's UI delegate class, once.
    unsafe fn install(delegate: *mut AnyObject) {
        INSTALLED.get_or_init(|| unsafe {
            let class = ffi::object_getClass(delegate) as *mut AnyClass;
            let a: AlertImp = alert;
            let c: ConfirmImp = confirm;
            let p: PromptImp = prompt;
            let methods: [(Sel, Imp, &std::ffi::CStr); 3] = [
                (sel!(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:), std::mem::transmute::<AlertImp, Imp>(a), c"v@:@@@@?"),
                (sel!(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:), std::mem::transmute::<ConfirmImp, Imp>(c), c"v@:@@@@?"),
                (
                    sel!(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:),
                    std::mem::transmute::<PromptImp, Imp>(p),
                    c"v@:@@@@@?",
                ),
            ];
            for (selector, imp, types) in methods {
                // wry has none of these; replace covers a wry that adds one.
                ffi::class_replaceMethod(class, selector, imp, types.as_ptr());
            }
        });
    }

    /// Takes the dialog plugin's `alert`/`confirm` script out of this browser's pages.
    unsafe fn drop_plugin_dialogs(wk: *mut AnyObject) {
        unsafe {
            let configuration: *mut AnyObject = msg_send![wk, configuration];
            if configuration.is_null() {
                return;
            }
            let controller: *mut AnyObject = msg_send![configuration, userContentController];
            if controller.is_null() {
                return;
            }
            let scripts: *mut AnyObject = msg_send![controller, userScripts];
            // Kept alive across the removal below.
            let Some(scripts) = Retained::retain(scripts) else { return };
            let count: usize = msg_send![&*scripts, count];
            let mut keep = Vec::with_capacity(count);
            let mut found = false;
            for i in 0..count {
                let script: *mut AnyObject = msg_send![&*scripts, objectAtIndex: i];
                let source = text(msg_send![script, source]);
                if source.contains("plugin:dialog|confirm") && source.contains("window.alert") {
                    found = true;
                } else if let Some(script) = Retained::retain(script) {
                    // `userScripts` is a live view: removeAllUserScripts releases its objects,
                    // so each kept script needs its own strong reference first.
                    keep.push(script);
                }
            }
            if !found {
                return;
            }
            let _: () = msg_send![controller, removeAllUserScripts];
            for script in keep {
                let _: () = msg_send![controller, addUserScript: &*script];
            }
        }
    }

    pub(super) fn watch(wk: *mut AnyObject, hook: Hook) {
        if wk.is_null() {
            return;
        }
        // SAFETY: `wk` is the live WKWebView, and this runs on the main thread.
        unsafe {
            let delegate: *mut AnyObject = msg_send![wk, UIDelegate];
            if delegate.is_null() {
                return;
            }
            install(delegate);
            // WebKit reads which panel methods a UI delegate has once, in setUIDelegate:, so a
            // delegate that got them later must be set again. wry keeps its own strong reference.
            let _: () = msg_send![wk, setUIDelegate: delegate];
            drop_plugin_dialogs(wk);
        }
        if let Ok(mut hooks) = hooks().lock() {
            hooks.insert(wk as usize, hook);
        }
    }

    fn reply(waiting: Waiting, ok: bool, value: Option<String>) {
        match waiting.reply {
            Reply::Alert(block) => block.call(()),
            Reply::Confirm(block) => block.call((Bool::new(ok),)),
            Reply::Prompt(block) => match value.filter(|_| ok) {
                Some(value) => {
                    let value = NSString::from_str(&value);
                    block.call((Retained::as_ptr(&value) as *mut NSString,));
                }
                None => block.call((std::ptr::null_mut(),)),
            },
        }
    }

    pub(super) fn answer(id: &str, ok: bool, value: Option<String>) -> bool {
        let Some(waiting) = WAITING.with(|w| w.borrow_mut().remove(id)) else { return false };
        let hook = hook_of(waiting.wk as *mut AnyObject);
        // An alert's OK takes no text; a prompt's Cancel sends none.
        reply(waiting, ok, value);
        if let Some(hook) = hook {
            hook(Note::Closed { id: id.to_string() });
        }
        true
    }

    pub(super) fn forget(wk: *mut AnyObject) {
        let ids: Vec<String> = WAITING.with(|w| w.borrow().iter().filter(|(_, x)| x.wk == wk as usize).map(|(id, _)| id.clone()).collect());
        for id in ids {
            answer(&id, false, None);
        }
        if let Ok(mut hooks) = hooks().lock() {
            hooks.remove(&(wk as usize));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dialog(label: &str, id: &str) -> Dialog {
        Dialog { id: id.into(), label: label.into(), kind: "confirm", message: "Delete “Orbit”?".into(), value: None, origin: "localhost:3000".into(), agent: None }
    }

    #[test]
    fn a_dialog_names_the_agent_acting_in_that_browser() {
        let dialogs = PageDialogs::default();
        {
            let _acting = dialogs.acting("a", "Nia");
            assert_eq!(dialogs.opened(dialog("a", "1")).agent.as_deref(), Some("Nia"));
        }
        // The agent's step ended: a later question is the page's own.
        assert_eq!(dialogs.opened(dialog("a", "2")).agent, None);
        assert_eq!(dialogs.opened(dialog("b", "3")).agent, None);
    }

    #[test]
    fn only_its_own_close_ends_a_dialog() {
        let dialogs = PageDialogs::default();
        dialogs.opened(dialog("a", "1"));
        dialogs.closed("a", "old");
        assert!(dialogs.open_on("a").is_some());
        dialogs.closed("a", "1");
        assert!(dialogs.open_on("a").is_none());
    }

    #[test]
    fn the_agent_is_told_what_the_page_asks() {
        let note = agent_note(&dialog("a", "1"));
        assert!(note.contains("asks a question: “Delete “Orbit”?”"));
        assert!(note.contains("Only the human"));
    }

    #[test]
    fn the_fallback_keeps_native_dialogs() {
        assert!(PLUGIN_DIALOG_FALLBACK_SCRIPT.contains(r"/\[native code\]/"));
        assert!(PLUGIN_DIALOG_FALLBACK_SCRIPT.contains("if(!n(window.confirm))"));
    }
}
