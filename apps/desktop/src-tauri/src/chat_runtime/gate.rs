//! The approval gate (ADR-0070 §4–5, §9): a risky action asked by LotusBot or a chat it started
//! waits for the user to click Approve on a card in the asking chat. Rust decides, not the prompt:
//! the Soul, an allow rule or "Allow everything" cannot skip it, and a typed "yes" answers nothing.
//!
//! Two paths reach it: the Lotus MCP sidecar asks `/v1/gate` before every tool call
//! ([`ChatRuntime::gate_tool`], classified by `tool_risk.rs`), and the bridge's PreToolUse hook sends
//! a risky Bash command as `gate/request`. Both get the same card, the same 30-minute timeout and the
//! same refusals. Chats outside LotusBot's tree are never gated.
//!
//! Best-effort against mistakes, not against an agent that means to get round it: the asking chat
//! names itself, and a chat with Bash can call Lotus directly. See ADR-0070 §9.

use std::time::Duration;

use serde_json::{json, Value};
use tokio::sync::oneshot;

use super::{ChatRuntime, Decision};

/// How long a card waits before it is rejected by itself (decided 2026-12-05).
pub const TIMEOUT: Duration = Duration::from_secs(30 * 60);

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

/// The sidecar's answer before a tool call.
#[derive(Debug, PartialEq, Eq)]
pub struct ToolGate {
    pub verdict: Verdict,
    /// Wrap the result as untrusted (an outside tool, called in LotusBot's tree).
    pub outside: bool,
}

impl ToolGate {
    pub fn to_wire(&self) -> Value {
        json!({
            "runs": self.verdict.runs(),
            "verdict": self.verdict.code(),
            "message": self.verdict.refusal("nothing was done"),
            "outside": self.outside,
        })
    }
}

/// Closes a card whose asker went away (its HTTP request dropped mid-wait): a click on it would
/// reach nobody, and the card would hang on screen.
struct CardGuard {
    runtime: Option<ChatRuntime>,
    id: String,
    caller: String,
}

impl Drop for CardGuard {
    fn drop(&mut self) {
        let Some(runtime) = self.runtime.take() else { return };
        let mut core = runtime.inner.core.lock();
        core.gates.remove(&self.id);
        let message = "the agent stopped waiting for this card";
        let event = json!({ "type": "interaction/resolved", "interactionId": self.id, "decision": "expired", "message": message, "answers": null });
        let _ = core.ingest(&self.caller, event);
    }
}

/// A card waiting for its click: the chat it sits in, and where the answer goes.
pub(super) struct Pending {
    pub thread_id: String,
    pub answer: oneshot::Sender<Decision>,
    /// The card as the chat shows it, and when it was asked, for the phone's list (#392).
    pub card: Value,
    pub at: i64,
}

impl super::Core {
    /// Keeps `outside_seen` right as a chat's events arrive (ADR-0070 §13): whether this turn read text
    /// from outside Lotus, which makes a prompt sent on to another agent need the card.
    pub(super) fn track_outside(&mut self, thread_id: &str, event: &Value) -> Result<(), String> {
        match super::store::event_type(event) {
            // A new message: what the last turn read from outside no longer holds prompts back.
            // Unless the message carries Automation posts: those are outside content from its start.
            "turn/started" => {
                if self.outside_next_turn.remove(thread_id) {
                    self.outside_seen.insert(thread_id.to_string());
                } else {
                    self.outside_seen.remove(thread_id);
                }
            }
            // LotusBot's connectors and the web never pass `gate_tool`; its timeline shows them.
            "item/started" if super::tool_risk::item_reads_outside(&event["item"]) => {
                let role = self.store()?.thread(thread_id)?.and_then(|t| t.role);
                if role.as_deref() == Some(super::lotusbot::ROLE) {
                    self.outside_seen.insert(thread_id.to_string());
                }
            }
            _ => {}
        }
        Ok(())
    }
}

impl ChatRuntime {
    /// Lotus tells the gate whether a window can show a card; none means every risky action is refused.
    pub fn on_gate_ui(&self, present: impl Fn() -> bool + Send + Sync + 'static) {
        *self.inner.gate_ui.lock() = Some(Box::new(present));
    }

    pub fn on_gh_logins(&self, logins: impl Fn() -> Vec<String> + Send + Sync + 'static) {
        *self.inner.gh_logins.lock() = Some(Box::new(logins));
    }

    fn gh_logins(&self) -> Vec<String> {
        match self.inner.gh_logins.lock().as_ref() {
            Some(logins) => logins(),
            None => crate::github_tools::logins(&crate::automation_host::list_gh_accounts()).unwrap_or_default(),
        }
    }

    fn gate_ui_present(&self) -> bool {
        self.inner.gate_ui.lock().as_ref().is_some_and(|present| present())
    }

    /// The sidecar asks before each Lotus tool call: whether it may run, and whether its result
    /// must be wrapped as untrusted. `closes` is how many agents the call would close (ensure_fleet).
    pub async fn gate_tool(&self, caller: Option<&str>, tool: &str, args: &Value, closes: usize) -> Result<ToolGate, String> {
        use super::tool_risk::{class_of, sends_prompt, Rule};
        let class = class_of(tool);
        let not_gated = ToolGate { verdict: Verdict::NotGated, outside: false };
        let Some(caller) = caller else { return Ok(not_gated) };
        if self.lotusbot_lineage(caller)?.is_none() {
            return Ok(not_gated);
        }
        let outside = class.is_some_and(|c| c.outside);
        let risky = {
            let mut core = self.inner.core.lock();
            let read_outside = core.outside_seen.contains(caller);
            if outside {
                core.outside_seen.insert(caller.to_string());
            }
            match class.map(|c| c.rule) {
                // A tool this table does not know yet asks, rather than running unchecked.
                None | Some(Rule::Risky) => true,
                Some(Rule::Safe) => false,
                Some(Rule::DeleteAction) => args["action"] == "delete",
                Some(Rule::BulkClose) => closes > 1,
                Some(Rule::SendsPrompt) => read_outside && sends_prompt(tool, args),
            }
        };
        if !risky {
            return Ok(ToolGate { verdict: Verdict::NotGated, outside });
        }
        let ask = self.ask_for(tool, args, closes)?;
        Ok(ToolGate { verdict: self.ask_user(Some(caller), ask).await?, outside })
    }

    /// Whether this chat's turn has read text from outside Lotus so far.
    pub fn has_read_outside(&self, thread_id: &str) -> bool {
        self.inner.core.lock().outside_seen.contains(thread_id)
    }

    /// Asked by the sidecar after `lotus_chat_wait` or `lotus_chat_read` ran (#401): a chat's own
    /// words are outside content when that chat brought in outside text. Only the result says so:
    /// before the wait, the child may not have read anything yet. True marks the caller as having
    /// read outside content, and tells the sidecar to wrap the result.
    pub fn after_tool(&self, caller: Option<&str>, tool: &str, args: &Value) -> Result<bool, String> {
        let Some(caller) = caller else { return Ok(false) };
        if !matches!(tool, "lotus_chat_wait" | "lotus_chat_read") || self.lotusbot_lineage(caller)?.is_none() {
            return Ok(false);
        }
        let outside = self.chats_read_outside(args)?;
        if outside {
            self.inner.core.lock().outside_seen.insert(caller.to_string());
        }
        Ok(outside)
    }

    /// Whether a chat named in `chatIds` or `chatId` ever brought in outside text (#401).
    fn chats_read_outside(&self, args: &Value) -> Result<bool, String> {
        let ids: Vec<&str> = args["chatIds"].as_array().into_iter().flatten().chain(std::iter::once(&args["chatId"])).filter_map(Value::as_str).collect();
        let mut core = self.inner.core.lock();
        for id in ids {
            let events = core.store()?.events_after(id, 0)?;
            if events.iter().any(|e| {
                matches!(super::store::event_type(&e.event), "item/started" | "item/completed")
                    && super::tool_risk::item_reads_outside(&e.event["item"])
            }) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// The card for a risky Lotus tool call.
    fn ask_for(&self, tool: &str, args: &Value, closes: usize) -> Result<Ask, String> {
        let threads = self.list_threads()?;
        let chat = |key: &str| {
            let id = args[key].as_str().unwrap_or_default();
            threads.iter().find(|t| t.id == id).and_then(|t| t.title.clone()).unwrap_or_else(|| id.to_string())
        };
        let reason = args["reason"].as_str().map(str::trim).filter(|r| !r.is_empty()).map(str::to_string);
        let (tool_label, title, target) = match tool {
            "lotus_chat_manage" => {
                let titles: Vec<String> = args["chatIds"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .map(|id| threads.iter().find(|t| t.id == id).and_then(|t| t.title.clone()).unwrap_or_else(|| id.to_string()))
                    .collect();
                let title = match titles.as_slice() {
                    [one] => format!("Delete chat “{one}”"),
                    many => format!("Delete {} chats", many.len()),
                };
                (format!("{tool} · delete"), title, titles.iter().map(|t| format!("“{t}”")).collect::<Vec<_>>().join(", "))
            }
            "lotus_chat_merge" => (tool.to_string(), format!("Merge “{}” into this chat's branch", chat("chatId")), chat("chatId")),
            "lotus_chat_discard" => (tool.to_string(), format!("Discard “{}”, its worktree and branch", chat("chatId")), chat("chatId")),
            "lotus_close_cell" => {
                let pane = args["paneId"].as_str().unwrap_or_default();
                (tool.to_string(), "Close an agent and remove its pane".to_string(), pane.to_string())
            }
            "lotus_automation_delete" => (tool.to_string(), "Delete an automation and its history".to_string(), args["id"].as_str().unwrap_or_default().to_string()),
            "lotus_ensure_fleet" => {
                let provider = args["provider"].as_str().unwrap_or("agent");
                (tool.to_string(), format!("Close {closes} {provider} agents"), format!("{provider} → {}", args["count"]))
            }
            "lotus_chat_delegate" | "lotus_chat_tell" | "lotus_spawn_cell" | "lotus_dispatch_to_cell" => (
                tool.to_string(),
                "Send a prompt after reading outside content".to_string(),
                super::tool_risk::prompt_of(tool, args),
            ),
            // A GitHub write: the card is made from the arguments the write uses (#391).
            t if crate::github_write::is_write(t) => {
                let card = crate::github_write::card(t, args, &self.gh_logins())?;
                (t.to_string(), card.title, card.target)
            }
            _ => (tool.to_string(), format!("Use {tool}"), args.to_string().chars().take(400).collect()),
        };
        Ok(Ask { tool: tool_label, title, target, reason })
    }

    /// Asks the user before `caller` runs a risky action, when `caller` is LotusBot or under it.
    /// Blocks until a click, the timeout, or the card's turn ending.
    pub async fn ask_user(&self, caller: Option<&str>, ask: Ask) -> Result<Verdict, String> {
        let Some(caller) = caller else { return Ok(Verdict::NotGated) };
        if self.lotusbot_lineage(caller)?.is_none() {
            return Ok(Verdict::NotGated);
        }
        let fields = json!({ "kind": "gate", "toolName": ask.tool, "title": ask.title, "target": ask.target, "reason": ask.reason });
        let (id, verdict) = self.wait_for_card(caller, fields).await?;
        self.close_card(caller, &id, &verdict, None);
        Ok(verdict)
    }

    /// Shows a card made by Lotus in `caller`'s chat and waits for its click (or the timeout, or the
    /// card's turn ending). `fields` holds its `kind` and what it says. The card stays on screen until
    /// [`Self::close_card`]; it is closed for you when this returns `NoUi` or an error.
    pub(super) async fn wait_for_card(&self, caller: &str, fields: Value) -> Result<(String, Verdict), String> {
        if !self.gate_ui_present() {
            return Ok((String::new(), Verdict::NoUi));
        }
        let id = format!("gate-{}", uuid::Uuid::new_v4().simple());
        let (tx, rx) = oneshot::channel();
        let timeout = {
            let mut core = self.inner.core.lock();
            let turn = core.run(caller)?.active_turn.as_ref().map(|(turn, ..)| turn.clone());
            let mut card = json!({ "id": id, "itemId": null });
            if let (Some(card), Some(fields)) = (card.as_object_mut(), fields.as_object()) {
                card.extend(fields.clone());
            }
            let pending = Pending { thread_id: caller.to_string(), answer: tx, card: card.clone(), at: super::now_ms() };
            core.gates.insert(id.clone(), pending);
            if let Err(error) = core.ingest(caller, json!({ "type": "interaction/requested", "turnId": turn, "interaction": card })) {
                core.gates.remove(&id);
                return Err(error);
            }
            core.gate_timeout
        };
        let mut guard = CardGuard { runtime: Some(self.clone()), id: id.clone(), caller: caller.to_string() };
        let verdict = match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(Decision::Allow { .. })) => Verdict::Approved,
            Ok(Ok(Decision::Deny { message })) => Verdict::Rejected { message: Some(message) },
            // The card's turn ended or its chat went away: nobody can click it any more.
            Ok(Err(_)) => Verdict::Rejected { message: None },
            Err(_) => Verdict::TimedOut,
        };
        guard.runtime = None; // closed by the caller, with close_card
        Ok((id, verdict))
    }

    /// Turns an answered card into its one line of history. `denied` overrides an approval that could
    /// not be carried out, with the reason the line shows.
    pub(super) fn close_card(&self, caller: &str, id: &str, verdict: &Verdict, denied: Option<String>) {
        if matches!(verdict, Verdict::NotGated | Verdict::NoUi) {
            return;
        }
        let mut core = self.inner.core.lock();
        core.gates.remove(id);
        let (decision, message) = match (verdict, denied) {
            (_, Some(why)) => ("denied", Some(why)),
            (Verdict::Approved, None) => ("allowed", None),
            (Verdict::TimedOut, None) => ("expired", None),
            (Verdict::Rejected { message }, None) => ("denied", message.clone()),
            (Verdict::NotGated | Verdict::NoUi, None) => unreachable!("returned above"),
        };
        // A deleted chat cannot store it, and needs no history line.
        let _ = core.ingest(
            caller,
            json!({ "type": "interaction/resolved", "interactionId": id, "decision": decision, "message": message, "answers": null }),
        );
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

    /// Every card waiting for a click, oldest first, for Pocket's Needs you (#392).
    pub fn waiting_gates(&self) -> Vec<Value> {
        let mut core = self.inner.core.lock();
        let mut cards: Vec<(i64, String, String, Value)> =
            // A Soul / About you proposal is answered on the desktop only: the phone cannot show its lines (#389).
            core.gates
                .iter()
                .filter(|(_, p)| !is_proposal(&p.card))
                .map(|(id, p)| (p.at, id.clone(), p.thread_id.clone(), p.card.clone()))
                .collect();
        cards.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
        let store = core.store().ok();
        cards
            .into_iter()
            .map(|(at, id, thread_id, card)| {
                let thread = store.as_ref().and_then(|s| s.thread(&thread_id).ok().flatten());
                // LotusBot's own card carries its Soul avatar (#383); its folder is its cwd.
                let avatar = thread
                    .as_ref()
                    .filter(|t| t.role.as_deref() == Some(super::lotusbot::ROLE))
                    .map(|t| super::soul::avatar_text(&super::soul::read(std::path::Path::new(&t.cwd))));
                let chat = thread.and_then(|t| t.agent_name.or(t.title)).unwrap_or_else(|| "Chat".into());
                json!({
                    "id": id, "threadId": thread_id, "chat": chat, "at": at, "tool": card["toolName"],
                    "title": card["title"], "target": card["target"], "reason": card["reason"], "avatar": avatar,
                })
            })
            .collect()
    }

    /// Pocket's Approve or Reject. False when the card is no longer waiting: the first answer won.
    pub fn answer_gate_from_phone(&self, interaction_id: &str, approve: bool) -> Result<bool, String> {
        let Some((thread_id, proposal)) =
            self.inner.core.lock().gates.get(interaction_id).map(|p| (p.thread_id.clone(), is_proposal(&p.card)))
        else {
            return Ok(false);
        };
        if proposal {
            return Err("A Soul or About you change is answered on the desktop, where its lines show.".into());
        }
        let decision = if approve {
            Decision::Allow { answers: None, remember: false }
        } else {
            Decision::Deny { message: "The user rejected this.".into() }
        };
        self.answer_gate(&thread_id, interaction_id, decision)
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
            let answer = match runtime.ask_user(thread_id.as_deref(), ask).await {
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

fn is_proposal(card: &Value) -> bool {
    card["kind"] == "proposal"
}

/// Cards whose turn is over: nobody can click them, so they end as rejected (the waiting call gets
/// the closed channel). Called when a chat's turn ends or its session stops.
pub(super) fn close_cards_of(gates: &mut std::collections::HashMap<String, Pending>, thread_id: &str) {
    gates.retain(|_, pending| pending.thread_id != thread_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A chat with a running turn that calls `tool`, then whether a prompt it sends on needs the card.
    fn held_after(role: Option<&str>, tool: &str) -> bool {
        let store = super::super::store::Store::in_memory();
        let rt = ChatRuntime::with_store(Ok(store));
        let id = rt.create_thread("/tmp", None, None, None, None, None, None).unwrap().id;
        let mut core = rt.inner.core.lock();
        if let Some(role) = role {
            core.store().unwrap().set_role(&id, role).unwrap();
        }
        core.ingest(&id, json!({ "type": "turn/started", "turnId": "t1", "input": null })).unwrap();
        let item = json!({ "id": "i", "kind": "tool", "name": tool, "input": {}, "output": null, "status": "running" });
        core.ingest(&id, json!({ "type": "item/started", "turnId": "t1", "item": item })).unwrap();
        let held = core.outside_seen.contains(&id);
        core.ingest(&id, json!({ "type": "turn/completed", "turnId": "t1", "status": "completed", "error": null, "usage": null })).unwrap();
        core.ingest(&id, json!({ "type": "turn/started", "turnId": "t2", "input": null })).unwrap();
        assert!(!core.outside_seen.contains(&id), "the next message starts clean");
        held
    }

    #[test]
    fn lotusbots_connector_or_web_read_counts_as_outside_content() {
        let bot = Some(super::super::lotusbot::ROLE);
        assert!(held_after(bot, "mcp__claude_ai_Slack__slack_read_thread"));
        assert!(held_after(bot, "WebFetch"));
        assert!(!held_after(bot, "mcp__lotus__lotus_list_tasks"));
        assert!(!held_after(None, "mcp__claude_ai_Slack__slack_read_thread"), "an ordinary chat is never judged");
    }
}
