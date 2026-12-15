//! The standalone Lotus Browser window has no bar to ask in (#407). A page's `alert` and
//! `confirm` become a macOS sheet on that window, and the page waits for the person's answer.

use std::sync::Arc;

use tauri::{Manager, Runtime, Webview};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use super::{Dialog, Hook, Note};

/// What the window does with a page's question.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Question {
    /// An alert: shown with OK only.
    Tell,
    /// A confirm: OK or Cancel.
    Ask,
    /// A prompt (a sheet has no text field) or a camera or microphone request: answered no at once.
    Refuse,
}

pub(super) fn question(dialog: &Dialog) -> Question {
    match dialog.kind {
        "alert" => Question::Tell,
        "confirm" => Question::Ask,
        _ => Question::Refuse,
    }
}

/// Answers this window's page dialogs from now on: a sheet for alert and confirm, no for the rest.
pub fn ask_in_window<R: Runtime>(webview: &Webview<R>) {
    let app = webview.app_handle().clone();
    let window = webview.window();
    let hook: Hook = Arc::new(move |note| {
        let Note::Opened(dialog) = note else { return };
        let buttons = match question(&dialog) {
            Question::Tell => MessageDialogButtons::Ok,
            Question::Ask => MessageDialogButtons::OkCancel,
            Question::Refuse => {
                super::answer(&dialog.id, false, None);
                return;
            }
        };
        let (reply, id) = (app.clone(), dialog.id.clone());
        app.dialog()
            .message(dialog.message)
            .title(dialog.origin)
            .kind(MessageDialogKind::Info)
            .buttons(buttons)
            .parent(&window)
            .show(move |ok| {
                // WebKit takes the answer on the main thread only.
                let _ = reply.run_on_main_thread(move || {
                    super::answer(&id, ok, None);
                });
            });
    });
    super::watch_with(webview, hook);
}
