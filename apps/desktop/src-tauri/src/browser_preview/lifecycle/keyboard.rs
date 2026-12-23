//! An agent's page must not take the human's keyboard.
//!
//! Measured 2026-12-23 in a real WKWebView: when a page's script calls `focus()` — which every
//! click and typing step of an agent does, and many pages do while they load — WebKit makes the
//! page the window's first responder within 2–15 ms, even when the page is parked off-window. The
//! human's next letters in the chat then went into the agent's page.
//!
//! WebKit has a switch for this (`_setShouldSuppressFirstResponderChanges:`, WKWebViewPrivate).
//! With it on, the page's own focus still moves (typing by script works), the keyboard stays where
//! it was, and a real click by the human in the page still gives the page the keyboard. It is on
//! while a page is parked, and from an agent's use until [`HOLD`] after the last one; else off, so
//! a page the human opens can focus its own search field.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, Runtime, Webview};

/// How long after an agent's last use the page still cannot take the keyboard: a page that
/// focuses a field late (after a fetch, at the end of an animation).
pub(crate) const HOLD: Duration = Duration::from_secs(5);

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct Guard {
    parked: bool,
    until: Option<Instant>,
}

#[derive(Default)]
struct Guards(HashMap<String, Guard>);

impl Guards {
    fn is_on(&self, label: &str) -> bool {
        self.0.get(label).is_some_and(|g| g.parked || g.until.is_some())
    }

    /// True when no timer runs for this page yet, so the caller starts one.
    fn hold(&mut self, label: &str, now: Instant) -> bool {
        self.0.entry(label.to_string()).or_default().until.replace(now + HOLD).is_none()
    }

    /// How long the timer still has to wait; `None` when the hold ended (or the page closed).
    fn left(&mut self, label: &str, now: Instant) -> Option<Duration> {
        let guard = self.0.get_mut(label)?;
        let left = guard.until?.saturating_duration_since(now);
        if left.is_zero() {
            guard.until = None;
            return None;
        }
        Some(left)
    }

    fn set_parked(&mut self, label: &str, parked: bool) {
        self.0.entry(label.to_string()).or_default().parked = parked;
    }
}

fn guards() -> MutexGuard<'static, Guards> {
    static GUARDS: OnceLock<Mutex<Guards>> = OnceLock::new();
    GUARDS.get_or_init(Mutex::default).lock().unwrap_or_else(|e| e.into_inner())
}

/// An agent uses this page now, or is about to open it (the webview may not exist yet).
pub(crate) fn hold<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if !guards().hold(label, Instant::now()) {
        return;
    }
    let (app, label) = (app.clone(), label.to_string());
    if let Some(webview) = app.get_webview(&label) {
        apply(&webview);
    }
    tauri::async_runtime::spawn(async move {
        loop {
            let left = guards().left(&label, Instant::now());
            match left {
                Some(left) => tokio::time::sleep(left).await,
                None => break,
            }
        }
        if let Some(webview) = app.get_webview(&label) {
            apply(&webview);
        }
    });
}

pub(super) fn park<R: Runtime>(webview: &Webview<R>) {
    guards().set_parked(webview.label(), true);
    apply(webview);
}

pub(crate) fn unpark<R: Runtime>(webview: &Webview<R>) {
    guards().set_parked(webview.label(), false);
    apply(webview);
}

/// A new webview under a label an agent already holds.
pub(super) fn opened<R: Runtime>(webview: &Webview<R>) {
    if guards().is_on(webview.label()) {
        apply(webview);
    }
}

pub(super) fn closed(label: &str) {
    guards().0.remove(label);
}

/// Sets the switch to what the guard says. The state is read on the main thread, so two calls in
/// a row end with the newest one.
fn apply<R: Runtime>(webview: &Webview<R>) {
    #[cfg(target_os = "macos")]
    {
        let label = webview.label().to_string();
        let result = webview.with_webview(move |platform| {
            use objc2::runtime::AnyObject;
            use objc2::{msg_send, sel};
            let wk = platform.inner() as *mut AnyObject;
            if wk.is_null() {
                return;
            }
            let on = guards().is_on(&label);
            // SAFETY: `inner()` is the live WKWebView, on the main thread. The selector is WebKit
            // SPI, so it is asked for first: without it the page only keeps today's behaviour.
            unsafe {
                let known: bool = msg_send![wk, respondsToSelector: sel!(_setShouldSuppressFirstResponderChanges:)];
                if known {
                    let _: () = msg_send![wk, _setShouldSuppressFirstResponderChanges: on];
                }
            }
        });
        if let Err(err) = result {
            eprintln!("[Preview] could not guard the keyboard: {err}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = webview;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_an_agent_uses_is_guarded_until_the_hold_ends() {
        let mut guards = Guards::default();
        let start = Instant::now();
        assert!(!guards.is_on("a"));
        assert!(guards.hold("a", start), "the first use starts the timer");
        assert!(!guards.hold("a", start + Duration::from_secs(3)), "a later use only makes it longer");
        assert_eq!(guards.left("a", start + HOLD), Some(Duration::from_secs(3)));
        assert!(guards.is_on("a"));
        assert_eq!(guards.left("a", start + HOLD * 2), None);
        assert!(!guards.is_on("a"));
        assert!(guards.hold("a", start + HOLD * 3), "the next use starts a new timer");
    }

    #[test]
    fn a_parked_page_stays_guarded_after_the_hold() {
        let mut guards = Guards::default();
        let start = Instant::now();
        guards.set_parked("a", true);
        guards.hold("a", start);
        assert_eq!(guards.left("a", start + HOLD), None);
        assert!(guards.is_on("a"));
        guards.set_parked("a", false);
        assert!(!guards.is_on("a"));
    }

    #[test]
    fn showing_a_page_an_agent_still_uses_keeps_the_guard() {
        let mut guards = Guards::default();
        guards.set_parked("a", true);
        guards.hold("a", Instant::now());
        guards.set_parked("a", false);
        assert!(guards.is_on("a"));
    }
}
