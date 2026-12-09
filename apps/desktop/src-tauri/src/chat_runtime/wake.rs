//! LotusBot hears when a chat it started stops (#393). Delegation otherwise relies on LotusBot
//! calling `lotus_chat_wait` in its own turn: a child that ends after that turn (it waited on an
//! approval card, or simply ran long) would go unreported until the user asked.
//!
//! When one of LotusBot's own children ends a turn, it is noted as unreported. Once LotusBot is idle
//! and the child is done, Lotus sends LotusBot one short note naming every such child; LotusBot then
//! reads the results with `lotus_chat_wait` and reports. A child LotusBot already collected with
//! `lotus_chat_wait` is not reported again, so a lead that waits in its own turn costs no extra turn.
//! Kept in memory only: a restart forgets what was not reported yet.

use std::time::Duration;

use super::lotusbot::Kind;
use super::store::ThreadRecord;
use super::ChatRuntime;

/// How long after a turn ends LotusBot's note waits, so children ending together make one note.
/// A child with background tasks still running is looked at again after the same delay.
pub const DELAY: Duration = Duration::from_millis(1500);

/// Where each unreported child stands when Lotus looks: report it now, look again soon, or wait
/// for its next turn to end.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Ready {
    Now,
    Soon,
    Later,
}

/// The text the timeline shows for a wake note instead of a message bubble (`timeline.ts`).
fn shown_line(children: &[ThreadRecord]) -> String {
    let title = |t: &ThreadRecord| t.title.clone().unwrap_or_else(|| "Untitled chat".into());
    match children {
        [one] => format!("Finished: {}", title(one)),
        many => format!("{} chats finished: {}", many.len(), many.iter().map(title).collect::<Vec<_>>().join(", ")),
    }
}

/// The message LotusBot receives. The `shown` attribute is what the user reads in its timeline.
pub(super) fn note(children: &[ThreadRecord]) -> String {
    let attr = shown_line(children).replace(['"', '<', '>'], "'");
    let list = children
        .iter()
        .map(|t| format!("- \"{}\" (chatId {})", t.title.as_deref().unwrap_or("Untitled chat"), t.id))
        .collect::<Vec<_>>()
        .join("\n");
    let ids = children.iter().map(|t| format!("\"{}\"", t.id)).collect::<Vec<_>>().join(", ");
    format!(
        "<lotus-notice shown=\"{attr}\">Lotus, not the user: chats you started have stopped while you were idle.\n{list}\n\n\
         Read their results with lotus_chat_wait (chatIds [{ids}]), then tell the user in a few lines what each \
         one did or why it stopped. Do not start new work unless the user already asked for it.</lotus-notice>"
    )
}

impl ChatRuntime {
    /// A thread ended a turn (or its session). One of LotusBot's own children becomes unreported;
    /// any end in LotusBot's tree (LotusBot itself, a grandchild, a verifier) is a moment to look.
    pub(super) fn after_turn_end(&self, thread_id: &str) {
        let Ok(Some((kind, root))) = self.lotusbot_lineage(thread_id) else { return };
        if kind == Kind::Descendant {
            let mut core = self.inner.core.lock();
            let parent = core.store().ok().and_then(|s| s.thread(thread_id).ok().flatten()).and_then(|t| t.parent_id);
            if parent.as_deref() == Some(root.as_str()) {
                let pending = core.wake_pending.entry(root.clone()).or_default();
                if !pending.iter().any(|id| id == thread_id) {
                    pending.push(thread_id.to_string());
                }
            }
        }
        self.schedule_wake(root);
    }

    /// `lotus_chat_wait` handed these chats' results to their lead: nothing left to report.
    pub(super) fn collected(&self, ids: &[String]) {
        let mut core = self.inner.core.lock();
        for pending in core.wake_pending.values_mut() {
            pending.retain(|id| !ids.contains(id));
        }
        core.wake_pending.retain(|_, pending| !pending.is_empty());
    }

    fn schedule_wake(&self, root: String) {
        let delay = {
            let mut core = self.inner.core.lock();
            if !core.wake_pending.contains_key(&root) || !core.wake_scheduled.insert(root.clone()) {
                return;
            }
            core.wake_delay
        };
        // Events arrive on the bridge's tokio task; a unit test feeding them has no runtime.
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            self.inner.core.lock().wake_scheduled.remove(&root);
            return;
        };
        let runtime = self.clone();
        handle.spawn(async move {
            tokio::time::sleep(delay).await;
            runtime.inner.core.lock().wake_scheduled.remove(&root);
            runtime.wake(&root).await;
        });
    }

    fn ready(&self, thread: &ThreadRecord) -> Ready {
        let verifying = self.verify_state(&thread.id).is_some_and(|v| v.status == "verifying");
        match self.chat_state(thread) {
            _ if verifying => Ready::Soon,
            // A turn running or waiting on the user: its end is the next look.
            _ if thread.status.is_some() => Ready::Later,
            "done" => Ready::Now,
            // Ended moments ago, nothing left in the background: report it now. `lotus_chat_wait`
            // waits 10 s more for a turn Claude might start by itself (Verify needs that); here a
            // turn that does start ends later and wakes LotusBot again, so the wait buys nothing.
            "working" if !self.has_background(&thread.id) => Ready::Now,
            "working" => Ready::Soon,
            // Running, waiting on the user, queued, starting or out of quota: its turn ends later.
            _ => Ready::Later,
        }
    }

    /// The note for LotusBot `root`, when it is idle and a child is ready; those children leave the
    /// unreported list. Also whether to look again soon (a child still settling).
    pub(super) fn take_wake(&self, root: &str) -> (Option<String>, bool) {
        let Ok(threads) = self.list_threads() else { return (None, false) };
        let Some(bot) = threads.iter().find(|t| t.id == root) else {
            self.inner.core.lock().wake_pending.remove(root);
            return (None, false);
        };
        // A running LotusBot collects with lotus_chat_wait; its turn's end is the next look.
        let starting = self.inner.core.lock().lotusbot_starting.contains(root);
        if bot.archived || bot.status.is_some() || starting {
            return (None, false);
        }
        let pending = self.inner.core.lock().wake_pending.get(root).cloned().unwrap_or_default();
        let mut now = Vec::new();
        let mut keep = Vec::new();
        let mut soon = false;
        for id in pending {
            // A deleted child has nothing to report.
            let Some(thread) = threads.iter().find(|t| t.id == id) else { continue };
            match self.ready(thread) {
                Ready::Now => now.push(thread.clone()),
                Ready::Soon => {
                    soon = true;
                    keep.push(id);
                }
                Ready::Later => keep.push(id),
            }
        }
        let mut core = self.inner.core.lock();
        if keep.is_empty() {
            core.wake_pending.remove(root);
        } else {
            core.wake_pending.insert(root.to_string(), keep);
        }
        // A wake is Lotus, not the user: what LotusBot read from outside before it still holds
        // prompts back in the wake's turn (ADR-0070 §13).
        if !now.is_empty() && core.outside_seen.contains(root) {
            core.outside_next_turn.insert(root.to_string());
        }
        ((!now.is_empty()).then(|| note(&now)), soon)
    }

    async fn wake(&self, root: &str) {
        let (text, soon) = self.take_wake(root);
        if let Some(text) = text {
            let short = uuid::Uuid::new_v4().simple().to_string()[..6].to_string();
            if let Err(error) = self.send(root, &text, &format!("wake-{short}"), Vec::new()).await {
                eprintln!("[chat-runtime] could not tell LotusBot {root} its chats finished: {error}");
            }
        }
        if soon {
            self.schedule_wake(root.to_string());
        }
    }

    fn has_background(&self, thread_id: &str) -> bool {
        self.inner.core.lock().runs.get(thread_id).is_some_and(|r| r.background > 0)
    }

    /// What `lotus_chat_wait` reports for a chat it is not watching verify for.
    pub(super) fn chat_state(&self, thread: &ThreadRecord) -> &'static str {
        match thread.status {
            Some(status) => status,
            // Waiting for a free slot under LotusBot (ADR-0070 §14).
            None if self.is_queued(&thread.id) => "queued",
            // Not started yet: the message is sent but its turn has not begun.
            None if thread.last_turn_ended_at.is_none() => "starting",
            // Out of quota: Lotus sends it on when the limit resets.
            None if self.paused_until(&thread.id).is_some() => "paused",
            // Its turn ended but background work runs on, or just settled: it wakes by itself.
            None if self.still_busy(&thread.id) => "working",
            None => "done",
        }
    }
}
