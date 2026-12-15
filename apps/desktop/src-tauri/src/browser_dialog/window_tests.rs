use super::window::{question, Question};
use super::Dialog;

fn asked(kind: &'static str) -> Dialog {
    Dialog { id: "d-1".into(), label: "lotus-browser".into(), kind, message: "Leave?".into(), value: None, origin: "localhost:3000".into(), agent: None, still: None }
}

#[test]
fn an_alert_is_told_and_a_confirm_is_asked() {
    assert_eq!(question(&asked("alert")), Question::Tell);
    assert_eq!(question(&asked("confirm")), Question::Ask);
}

/// A sheet has no text field, and this window never lends the camera or the microphone.
#[test]
fn a_prompt_and_a_capture_request_are_refused_at_once() {
    assert_eq!(question(&asked("prompt")), Question::Refuse);
    assert_eq!(question(&asked("media")), Question::Refuse);
}
