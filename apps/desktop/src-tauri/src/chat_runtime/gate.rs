//! The approval gate (ADR-0070 §4–5, §9): a risky action asked by LotusBot or a chat it started
//! waits for the user to click Approve on a card in the asking chat. Rust decides, not the prompt:
//! the Soul, an allow rule or "Allow everything" cannot skip it, and a typed "yes" answers nothing.
//!
//! Two paths reach it: a Lotus tool handler (`lotus_chat_manage` delete) calls [`ChatRuntime::gate`]
//! itself, and the bridge's PreToolUse hook sends a risky Bash command as `gate/request`. Both get
//! the same card, the same 30-minute timeout and the same refusals. Chats outside LotusBot's tree
//! are never gated.

use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::oneshot;

use super::{ChatRuntime, Decision};

/// How long a card waits before it is rejected by itself (decided 2026-12-05).
pub const TIMEOUT: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Risk {
    Safe,
    Risky,
}

/// How risky a Lotus action is: one place for every tool (#387 fills in the rest; unknown is safe
/// for now). `action` is the tool's own verb where one tool does several things.
pub fn risk(tool: &str, action: Option<&str>) -> Risk {
    match (tool, action) {
        ("lotus_chat_manage", Some("delete")) => Risk::Risky,
        // Only commands the bridge's risky-command list matched are sent here.
        ("Bash", _) => Risk::Risky,
        _ => Risk::Safe,
    }
}

/// What the card says: the tool, what it does in a few words, its exact target, the agent's reason.
#[derive(Debug, Clone)]
pub struct Ask {
    /// The tool as the card names it, e.g. "lotus_chat_manage · delete" or "Bash".
    pub tool: String,
    /// What would happen, e.g. "Delete chat “Old experiment”".
    pub title: String,
    pub target: String,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// Not LotusBot's tree, or not a risky action: runs as it always did.
    NotGated,
    Approved,
    Rejected { message: Option<String> },
    TimedOut,
    /// No Lotus window to show the card in.
    NoUi,
}

impl Verdict {
    pub fn runs(&self) -> bool {
        matches!(self, Verdict::NotGated | Verdict::Approved)
    }

    fn code(&self) -> &'static str {
        match self {
            Verdict::NotGated => "notGated",
            Verdict::Approved => "approved",
            Verdict::Rejected { .. } => "rejected",
            Verdict::TimedOut => "timedOut",
            Verdict::NoUi => "noUi",
        }
    }

    /// What the agent reads when it may not go ahead; `nothing` says what did not happen.
    pub fn refusal(&self, nothing: &str) -> Option<String> {
        Some(match self {
            Verdict::NotGated | Verdict::Approved => return None,
            Verdict::Rejected { message } => {
                let note = message.as_deref().filter(|m| !m.trim().is_empty()).map(|m| format!(" Their note: {m}")).unwrap_or_default();
                format!("The user rejected this on the approval card; {nothing}.{note} Do not try it again unless they ask.")
            }
            Verdict::TimedOut => format!(
                "The approval card expired after 30 minutes without an answer; {nothing}. Tell the user, and ask again only if they still want it."
            ),
            Verdict::NoUi => format!("No Lotus window is open to approve this; {nothing}. Ask the user to do it from Lotus."),
        })
    }

    /// The bridge's `gate/request` answer.
    pub fn to_wire(&self, nothing: &str) -> Value {
        json!({ "verdict": self.code(), "message": self.refusal(nothing) })
    }
}

/// A card waiting for its click: the chat it sits in, and where the answer goes.
pub(super) struct Pending {
    pub thread_id: String,
    pub answer: oneshot::Sender<Decision>,
}

impl ChatRuntime {
    /// Lotus tells the gate whether a window can show a card; none means every risky action is refused.
    pub fn on_gate_ui(&self, present: impl Fn() -> bool + Send + Sync + 'static) {
        *self.inner.gate_ui.lock() = Some(Box::new(present));
    }

    fn gate_ui_present(&self) -> bool {
        self.inner.gate_ui.lock().as_ref().is_some_and(|present| present())
    }

    /// Asks the user before `caller` runs a risky action, when `caller` is LotusBot or under it.
    /// Blocks until a click, the timeout, or the card's turn ending.
    pub async fn gate(&self, caller: Option<&str>, action: Option<&str>, ask: Ask) -> Result<Verdict, String> {
        let tool = ask.tool.split(" · ").next().unwrap_or_default().to_string();
        let Some(caller) = caller else { return Ok(Verdict::NotGated) };
        if risk(&tool, action) == Risk::Safe || self.lotusbot_lineage(caller)?.is_none() {
            return Ok(Verdict::NotGated);
        }
        if !self.gate_ui_present() {
            return Ok(Verdict::NoUi);
        }
        let id = format!("gate-{}", uuid::Uuid::new_v4().simple());
        let (tx, rx) = oneshot::channel();
        let timeout = {
            let mut core = self.inner.core.lock();
            let turn = core.run(caller)?.active_turn.as_ref().map(|(turn, ..)| turn.clone());
            core.gates.insert(id.clone(), Pending { thread_id: caller.to_string(), answer: tx });
            let card = json!({
                "id": id, "kind": "gate", "itemId": null, "toolName": ask.tool,
                "title": ask.title, "target": ask.target, "reason": ask.reason,
            });
            if let Err(error) = core.ingest(caller, json!({ "type": "interaction/requested", "turnId": turn, "interaction": card })) {
                core.gates.remove(&id);
                return Err(error);
            }
            core.gate_timeout
        };
        let verdict = match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Decision::Allow { .. })) => Verdict::Approved,
            Ok(Ok(Decision::Deny { message })) => Verdict::Rejected { message: Some(message) },
            // The card's turn ended or its chat went away: nobody can click it any more.
            Ok(Err(_)) => Verdict::Rejected { message: None },
            Err(_) => Verdict::TimedOut,
        };
        let mut core = self.inner.core.lock();
        core.gates.remove(&id);
        let (decision, message) = match &verdict {
            Verdict::Approved => ("allowed", None),
            Verdict::TimedOut => ("expired", None),
            Verdict::Rejected { message } => ("denied", message.clone()),
            Verdict::NotGated | Verdict::NoUi => unreachable!("only a shown card is answered"),
        };
        // A deleted chat cannot store it, and needs no history line.
        let _ = core.ingest(
            caller,
            json!({ "type": "interaction/resolved", "interactionId": id, "decision": decision, "message": message, "answers": null }),
        );
        Ok(verdict)
    }

    /// The user's click on a gate card. False when `interaction_id` is not one.
    pub(super) fn answer_gate(&self, thread_id: &str, interaction_id: &str, decision: Decision) -> Result<bool, String> {
        let mut core = self.inner.core.lock();
        match core.gates.get(interaction_id) {
            None => Ok(false),
            Some(pending) if pending.thread_id != thread_id => Err("that approval belongs to another chat".into()),
            Some(_) => {
                let pending = core.gates.remove(interaction_id).expect("found above");
                let _ = pending.answer.send(decision);
                Ok(true)
            }
        }
    }

    /// The bridge's PreToolUse hook found a risky command in a chat: same card, answered back to it.
    pub(super) fn gate_from_bridge(&self, request_id: String, params: Value) {
        let Ok(handle) = tokio::runtime::Handle::try_current() else { return };
        let runtime = self.clone();
        handle.spawn(async move {
            let text = |key: &str| params[key].as_str().map(str::to_string);
            let ask = Ask {
                tool: text("toolName").unwrap_or_else(|| "Bash".into()),
                title: text("title").unwrap_or_else(|| "Run a risky command".into()),
                target: text("target").unwrap_or_default(),
                reason: text("reason").filter(|r| !r.trim().is_empty()),
            };
            let thread_id = text("threadId");
            let answer = match runtime.gate(thread_id.as_deref(), None, ask).await {
                Ok(verdict) => verdict.to_wire("the command did not run"),
                Err(error) => json!({ "verdict": "rejected", "message": format!("The approval gate failed ({error}); the command did not run.") }),
            };
            if let Some(bridge) = runtime.current_bridge() {
                if let Err(error) = bridge.reply(&request_id, answer).await {
                    eprintln!("[chat-runtime] gate answer for {request_id} not sent: {error}");
                }
            }
        });
    }
}

/// Cards whose turn is over: nobody can click them, so they end as rejected (the waiting call gets
/// the closed channel). Called when a chat's turn ends or its session stops.
pub(super) fn close_cards_of(gates: &mut std::collections::HashMap<String, Pending>, thread_id: &str) {
    gates.retain(|_, pending| pending.thread_id != thread_id);
}
