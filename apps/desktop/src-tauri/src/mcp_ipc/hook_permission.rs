//! Real approvals for a TUI Claude pane, through Claude's blocking `PermissionRequest` hook.
//!
//! The hook script posts the CLI's payload to `/v1/hook/permission` and waits. The request stays
//! open here until someone answers — the phone, through `/api/fleet/:pane/permission` — and the
//! answer goes back to Claude as the hook's decision. The TUI draws its own dialog at the same
//! time, so the keyboard can still answer; Claude then kills the hook, the connection drops and
//! the pending entry closes itself (spike 2026-11-28, `plans/pocket-one-session-two-views/`).
//!
//! Replaces reading the options off the screen for every gated tool. `AskUserQuestion` is held
//! too when it is one single-choice question; a multi-select or several questions stay on the
//! screen path.

use std::collections::HashMap;

use parking_lot::Mutex;
use serde_json::{json, Value};
use tokio::sync::oneshot;

use crate::permission_prompt::{PermissionPrompt, PromptOption};

/// Shorter than the hook's own `timeout` (600 s in settings), so the host answers "no decision"
/// before Claude gives up on the hook: the TUI dialog then simply stays, nothing is decided.
pub const HOOK_WAIT_SECS: u64 = 580;

const ASK_USER_QUESTION: &str = "AskUserQuestion";

/// What the deny reaches the model as, verbatim.
const DENY_MESSAGE: &str = "The operator denied this in Lotus.";

/// The part of the CLI payload this host reads.
#[derive(Debug, Clone, PartialEq)]
pub struct HookPermissionRequest {
    pub tool_name: String,
    pub tool_input: Value,
    /// Claude's own "don't ask again" choices; handed back whole as `updatedPermissions`.
    pub suggestions: Vec<Value>,
    pub session_id: Option<String>,
}

pub fn parse_request(body: &[u8]) -> Option<HookPermissionRequest> {
    let value: Value = serde_json::from_slice(body).ok()?;
    let tool_name = value.get("tool_name")?.as_str()?.trim().to_string();
    if tool_name.is_empty() {
        return None;
    }
    Some(HookPermissionRequest {
        tool_name,
        tool_input: value.get("tool_input").cloned().unwrap_or(Value::Null),
        suggestions: value
            .get("permission_suggestions")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        session_id: value
            .get("session_id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
    })
}

/// A request the card cannot carry; its dialog keeps the screen-read path.
pub fn is_tui_only(req: &HookPermissionRequest) -> bool {
    req.tool_name == ASK_USER_QUESTION && single_question(&req.tool_input).is_none()
}

/// The question text and option labels of an `AskUserQuestion` the card can hold: exactly one
/// question, single choice, every option labelled.
fn single_question(input: &Value) -> Option<(&str, Vec<&str>)> {
    let [q] = input.get("questions")?.as_array()?.as_slice() else {
        return None;
    };
    if q.get("multiSelect").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    let text = q.get("question")?.as_str()?;
    let labels: Option<Vec<&str>> = q
        .get("options")?
        .as_array()?
        .iter()
        .map(|o| o.get("label").and_then(Value::as_str))
        .collect();
    let labels = labels.filter(|l| !l.is_empty())?;
    Some((text, labels))
}

fn numbered(labels: impl IntoIterator<Item = String>) -> Vec<PromptOption> {
    labels
        .into_iter()
        .enumerate()
        .map(|(i, label)| PromptOption {
            key: (i + 1).to_string(),
            label,
            selected: i == 0,
        })
        .collect()
}

/// One line saying what the tool will touch, or `None` for a tool with no obvious target.
fn target_of(input: &Value) -> Option<String> {
    let text = ["command", "file_path", "notebook_path", "path", "url", "pattern", "plan"]
        .iter()
        .find_map(|key| input.get(*key).and_then(Value::as_str))?;
    let line = text.lines().next().unwrap_or("").trim();
    if line.is_empty() {
        return None;
    }
    let mut out: String = line.chars().take(200).collect();
    if line.chars().count() > 200 || text.lines().nth(1).is_some() {
        out.push('…');
    }
    Some(out)
}

/// The words for the "don't ask again" option, built from what Claude itself offers.
/// `None` when Claude offered nothing, and then the option does not exist.
fn always_label(suggestions: &[Value]) -> Option<String> {
    let parts: Vec<String> = suggestions.iter().filter_map(suggestion_words).collect();
    if parts.is_empty() {
        return None;
    }
    Some(format!("Allow, and {}", parts.join(" and ")))
}

fn suggestion_words(s: &Value) -> Option<String> {
    let scope = match s.get("destination").and_then(Value::as_str) {
        Some("session") | None => "this session",
        Some("localSettings") | Some("projectSettings") => "in this project",
        Some("userSettings") => "everywhere",
        Some(_) => "from now on",
    };
    match s.get("type").and_then(Value::as_str)? {
        "addRules" | "replaceRules" => {
            let rules: Vec<String> = s
                .get("rules")?
                .as_array()?
                .iter()
                .filter_map(|r| {
                    let tool = r.get("toolName")?.as_str()?;
                    Some(match r.get("ruleContent").and_then(Value::as_str) {
                        Some(content) => format!("{tool}({content})"),
                        None => tool.to_string(),
                    })
                })
                .collect();
            (!rules.is_empty()).then(|| format!("always allow {} {scope}", rules.join(", ")))
        }
        "addDirectories" => {
            let dirs: Vec<&str> = s
                .get("directories")?
                .as_array()?
                .iter()
                .filter_map(Value::as_str)
                .collect();
            (!dirs.is_empty()).then(|| format!("allow access to {} {scope}", dirs.join(", ")))
        }
        "setMode" => match s.get("mode").and_then(Value::as_str)? {
            "acceptEdits" => Some(format!("auto-accept edits {scope}")),
            mode => Some(format!("switch to {mode} mode {scope}")),
        },
        _ => None,
    }
}

/// The card: title like the bridge's (`Bash rm -f x`), digits as printed keys (ADR-8).
pub fn build_prompt(req: &HookPermissionRequest) -> PermissionPrompt {
    if req.tool_name == ASK_USER_QUESTION {
        if let Some((text, labels)) = single_question(&req.tool_input) {
            return PermissionPrompt {
                question: text.to_string(),
                options: numbered(labels.into_iter().map(str::to_string)),
                ask: Some("question".to_string()),
            };
        }
    }
    let question = match target_of(&req.tool_input) {
        Some(target) => format!("{} {target}", req.tool_name),
        None => format!("Allow {}?", req.tool_name),
    };
    let mut labels = vec!["Allow once".to_string()];
    if let Some(always) = always_label(&req.suggestions) {
        labels.push(always);
    }
    labels.push("Deny".to_string());
    PermissionPrompt { question, options: numbered(labels), ask: None }
}

/// The hook's stdout for the option behind `key`, or `None` for a key the card never printed.
fn decision_for(prompt: &PermissionPrompt, suggestions: &[Value], input: &Value, key: &str) -> Option<Value> {
    let index = prompt.options.iter().position(|o| o.key == key)?;
    if prompt.ask.as_deref() == Some("question") {
        let (text, _) = single_question(input)?;
        let mut updated = input.clone();
        updated["answers"] = json!({ text: prompt.options[index].label });
        return Some(json!({ "hookSpecificOutput": {
            "hookEventName": "PermissionRequest",
            "decision": { "behavior": "allow", "updatedInput": updated },
        }}));
    }
    let last = prompt.options.len() - 1;
    let decision = if index == last {
        json!({ "behavior": "deny", "message": DENY_MESSAGE })
    } else if index == 0 {
        json!({ "behavior": "allow" })
    } else {
        json!({ "behavior": "allow", "updatedPermissions": suggestions })
    };
    Some(json!({
        "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": decision }
    }))
}

struct Pending {
    id: u64,
    prompt: PermissionPrompt,
    suggestions: Vec<Value>,
    /// The tool's own input; a question's answer is sent back inside it.
    input: Value,
    tx: oneshot::Sender<Value>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum AnswerError {
    NotPending,
    UnknownKey,
}

/// At most one open request per pane: a TUI shows one dialog at a time.
#[derive(Default)]
pub struct HookPermissions {
    pending: Mutex<HashMap<String, Pending>>,
    next_id: Mutex<u64>,
}

impl HookPermissions {
    /// Opens a request. A request already open for the pane is dropped: its hook gets "no
    /// decision", which leaves that dialog to the TUI.
    pub fn open(
        &self,
        pane_id: &str,
        prompt: PermissionPrompt,
        suggestions: Vec<Value>,
    ) -> (u64, oneshot::Receiver<Value>) {
        self.insert(pane_id, prompt, suggestions, Value::Null)
    }

    /// Opens an `AskUserQuestion`; `input` is echoed back with the pick as `answers`.
    pub fn open_question(
        &self,
        pane_id: &str,
        prompt: PermissionPrompt,
        input: Value,
    ) -> (u64, oneshot::Receiver<Value>) {
        self.insert(pane_id, prompt, Vec::new(), input)
    }

    fn insert(
        &self,
        pane_id: &str,
        prompt: PermissionPrompt,
        suggestions: Vec<Value>,
        input: Value,
    ) -> (u64, oneshot::Receiver<Value>) {
        let id = {
            let mut next = self.next_id.lock();
            *next += 1;
            *next
        };
        let (tx, rx) = oneshot::channel();
        self.pending.lock().insert(
            pane_id.to_string(),
            Pending { id, prompt, suggestions, input, tx },
        );
        (id, rx)
    }

    pub fn prompt_of(&self, pane_id: &str) -> Option<PermissionPrompt> {
        self.pending.lock().get(pane_id).map(|p| p.prompt.clone())
    }

    pub fn is_pending(&self, pane_id: &str) -> bool {
        self.pending.lock().contains_key(pane_id)
    }

    /// Answers the open request with the option behind `key`. The request closes either way
    /// except for an unknown key, which leaves it open for a real one.
    pub fn answer(&self, pane_id: &str, key: &str) -> Result<(), AnswerError> {
        let mut pending = self.pending.lock();
        let open = pending.get(pane_id).ok_or(AnswerError::NotPending)?;
        let decision =
            decision_for(&open.prompt, &open.suggestions, &open.input, key.trim()).ok_or(AnswerError::UnknownKey)?;
        let open = pending.remove(pane_id).expect("checked above");
        // A send that fails means the hook already went away (the keyboard won the race).
        // Reported as not pending, so the caller does not claim an answer nobody received.
        open.tx.send(decision).map_err(|_| AnswerError::NotPending)
    }

    /// The agent moved on: drops whatever the pane holds, so its hook gets "no decision".
    pub fn dismiss(&self, pane_id: &str) -> bool {
        self.pending.lock().remove(pane_id).is_some()
    }

    /// Closes request `id` if it is still the open one. True when it was.
    pub fn close(&self, pane_id: &str, id: u64) -> bool {
        let mut pending = self.pending.lock();
        if pending.get(pane_id).is_some_and(|p| p.id == id) {
            pending.remove(pane_id);
            return true;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn payload(extra: Value) -> Vec<u8> {
        let mut base = json!({
            "session_id": "s-1",
            "hook_event_name": "PermissionRequest",
            "tool_name": "Bash",
            "tool_input": { "command": "rm -f /tmp/x", "description": "Delete" },
        });
        base.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        serde_json::to_vec(&base).unwrap()
    }

    #[test]
    fn parses_the_cli_payload() {
        let req = parse_request(&payload(json!({
            "permission_suggestions": [{ "type": "setMode", "mode": "acceptEdits", "destination": "session" }]
        })))
        .unwrap();
        assert_eq!(req.tool_name, "Bash");
        assert_eq!(req.session_id.as_deref(), Some("s-1"));
        assert_eq!(req.suggestions.len(), 1);
        assert!(parse_request(b"not json").is_none());
        assert!(parse_request(br#"{"tool_name":"  "}"#).is_none());
    }

    #[test]
    fn without_suggestions_the_card_is_allow_or_deny() {
        let prompt = build_prompt(&parse_request(&payload(json!({}))).unwrap());
        assert_eq!(prompt.question, "Bash rm -f /tmp/x");
        let labels: Vec<_> = prompt.options.iter().map(|o| (o.key.as_str(), o.label.as_str())).collect();
        assert_eq!(labels, vec![("1", "Allow once"), ("2", "Deny")]);
    }

    #[test]
    fn the_always_option_names_what_claude_offered() {
        let req = parse_request(&payload(json!({ "permission_suggestions": [
            { "type": "addDirectories", "directories": ["/tmp/p"], "destination": "session" },
            { "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "npm test:*" }], "behavior": "allow", "destination": "localSettings" },
        ]})))
        .unwrap();
        let prompt = build_prompt(&req);
        assert_eq!(
            prompt.options[1].label,
            "Allow, and allow access to /tmp/p this session and always allow Bash(npm test:*) in this project"
        );
        assert_eq!(prompt.options[2].label, "Deny");
    }

    #[test]
    fn a_multiline_command_is_cut_to_its_first_line() {
        let req = parse_request(&payload(json!({ "tool_input": { "command": "echo a\necho b" } }))).unwrap();
        assert_eq!(build_prompt(&req).question, "Bash echo a…");
    }

    #[test]
    fn answers_map_to_hook_decisions() {
        let suggestions = vec![json!({ "type": "setMode", "mode": "acceptEdits", "destination": "session" })];
        let req = HookPermissionRequest {
            tool_name: "Edit".into(),
            tool_input: json!({ "file_path": "a.ts" }),
            suggestions: suggestions.clone(),
            session_id: None,
        };
        let prompt = build_prompt(&req);
        let d = |k| decision_for(&prompt, &suggestions, &Value::Null, k).unwrap()["hookSpecificOutput"]["decision"].clone();
        assert_eq!(d("1"), json!({ "behavior": "allow" }));
        assert_eq!(d("2"), json!({ "behavior": "allow", "updatedPermissions": suggestions }));
        assert_eq!(d("3")["behavior"], "deny");
        assert!(decision_for(&prompt, &suggestions, &Value::Null, "4").is_none());
    }

    #[tokio::test]
    async fn an_answer_reaches_the_waiting_hook_and_closes_the_request() {
        let store = HookPermissions::default();
        let prompt = build_prompt(&parse_request(&payload(json!({}))).unwrap());
        let (_, rx) = store.open("p-1", prompt, vec![]);
        assert!(store.is_pending("p-1"));
        assert_eq!(store.answer("p-1", "9"), Err(AnswerError::UnknownKey));
        assert!(store.is_pending("p-1"), "a wrong key leaves the card up");
        store.answer("p-1", "1").unwrap();
        assert!(!store.is_pending("p-1"));
        assert_eq!(rx.await.unwrap()["hookSpecificOutput"]["decision"]["behavior"], "allow");
        assert_eq!(store.answer("p-1", "1"), Err(AnswerError::NotPending));
    }

    #[test]
    fn a_gone_hook_is_not_answered_and_an_old_close_does_not_close_a_new_request() {
        let store = HookPermissions::default();
        let prompt = build_prompt(&parse_request(&payload(json!({}))).unwrap());
        let (first, rx) = store.open("p-1", prompt.clone(), vec![]);
        drop(rx);
        assert_eq!(store.answer("p-1", "1"), Err(AnswerError::NotPending));

        let (second, _rx2) = store.open("p-1", prompt.clone(), vec![]);
        let (_third, _rx3) = store.open("p-1", prompt, vec![]);
        assert!(!store.close("p-1", first));
        assert!(!store.close("p-1", second), "replaced request is already gone");
        assert!(store.is_pending("p-1"));
    }

    #[test]
    fn dismiss_drops_the_open_request_and_its_hook_sees_no_decision() {
        let store = HookPermissions::default();
        assert!(!store.dismiss("p-1"));
        let prompt = build_prompt(&parse_request(&payload(json!({}))).unwrap());
        let (_id, mut rx) = store.open("p-1", prompt, vec![]);
        assert!(store.dismiss("p-1"));
        assert!(!store.is_pending("p-1"));
        assert!(rx.try_recv().is_err());
    }

    fn question_payload(questions: Value) -> Vec<u8> {
        payload(json!({ "tool_name": "AskUserQuestion", "tool_input": { "questions": questions } }))
    }

    fn color_question(multi: bool) -> Value {
        json!([{ "question": "Which color?", "header": "Color", "multiSelect": multi, "options": [
            { "label": "Red", "description": "warm" }, { "label": "Green", "description": "calm" }
        ]}])
    }

    #[test]
    fn one_single_choice_question_is_held_as_a_question_card() {
        let req = parse_request(&question_payload(color_question(false))).unwrap();
        assert!(!is_tui_only(&req));
        let prompt = build_prompt(&req);
        assert_eq!(prompt.question, "Which color?");
        assert_eq!(prompt.ask.as_deref(), Some("question"));
        let labels: Vec<_> = prompt.options.iter().map(|o| (o.key.as_str(), o.label.as_str())).collect();
        assert_eq!(labels, vec![("1", "Red"), ("2", "Green")]);
    }

    /// The card holds one choice; anything more stays on the screen path, as before.
    #[test]
    fn multi_select_or_several_questions_stay_on_the_screen_path() {
        let multi = parse_request(&question_payload(color_question(true))).unwrap();
        assert!(is_tui_only(&multi));
        let mut two = color_question(false);
        two.as_array_mut().unwrap().push(color_question(false)[0].clone());
        assert!(is_tui_only(&parse_request(&question_payload(two)).unwrap()));
        assert!(is_tui_only(&parse_request(&question_payload(json!([]))).unwrap()));
        assert!(!is_tui_only(&parse_request(&payload(json!({}))).unwrap()));
    }

    /// Claude takes the pick only as `updatedInput.answers` beside the original questions
    /// (probed live on 2.1.332: "Which color do you like? → Green").
    #[tokio::test]
    async fn a_question_is_answered_with_the_label_as_updated_input() {
        let store = HookPermissions::default();
        let req = parse_request(&question_payload(color_question(false))).unwrap();
        let (_id, rx) = store.open_question("p-1", build_prompt(&req), req.tool_input.clone());
        store.answer("p-1", "2").unwrap();
        let out = rx.await.unwrap();
        let decision = &out["hookSpecificOutput"]["decision"];
        assert_eq!(decision["behavior"], "allow");
        assert_eq!(decision["updatedInput"]["answers"], json!({ "Which color?": "Green" }));
        assert_eq!(decision["updatedInput"]["questions"], color_question(false));
    }
}
