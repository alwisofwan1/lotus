//! Undo after Send: what the reviewer sends waits a moment here before it goes, so a wrong click
//! can be taken back (automations redesign, decision 9).
//!
//! Every action on a waiting item is held — Send, Send all, Approve, Post result, Discard and an
//! Ask's answer. The outbox is memory only, on purpose: quitting Lotus while something is held
//! cancels it, and the item is still waiting when Lotus opens again. Nothing is ever published
//! that the reviewer did not see go.
//!
//! One hold per item at a time. Exactly one of "the wait ran out" and "Undo" wins, decided under
//! the outbox's lock, so an Undo that arrives as the wait ends either stops the send or reports
//! that it was too late — never both.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tokio::sync::oneshot;

/// How long an action waits before it goes.
pub const HOLD: Duration = Duration::from_secs(5);

/// What is being held, for the toast's words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HeldKind {
    Send,
    SendAll,
    Approve,
    PostResult,
    Discard,
    Answer,
}

/// One held action, as the surfaces list it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeldView {
    pub draft_id: String,
    pub kind: HeldKind,
    /// When it goes, in ms since the epoch.
    pub due_ms: i64,
    /// Every item it acts on, `draft_id` first: Send all sends a whole Slack thread's reviews.
    pub covers: Vec<String>,
}

struct Entry {
    id: u64,
    kind: HeldKind,
    due_ms: i64,
    covers: Vec<String>,
    undo: oneshot::Sender<()>,
}

#[derive(Default)]
pub struct Outbox {
    entries: Mutex<HashMap<String, Entry>>,
    next: AtomicU64,
}

/// The item is already held: Undo it first, or let it go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AlreadyHeld(pub HeldKind);

impl Outbox {
    pub fn new() -> Self {
        Self::default()
    }

    /// Holds `draft_id` for `delay`; `wait` on the ticket to learn whether it goes. `others` are
    /// the further items the action covers (Send all), listed with it and refused a hold of their own.
    pub fn hold(
        &self,
        draft_id: &str,
        others: &[String],
        kind: HeldKind,
        now_ms: i64,
        delay: Duration,
    ) -> Result<Ticket<'_>, AlreadyHeld> {
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let mut covers = vec![draft_id.to_string()];
        covers.extend(others.iter().filter(|o| o.as_str() != draft_id).cloned());
        if let Some(held) = entries
            .values()
            .find(|e| e.covers.iter().any(|c| covers.contains(c)))
        {
            return Err(AlreadyHeld(held.kind));
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (undo, undone) = oneshot::channel();
        let due_ms = now_ms + i64::try_from(delay.as_millis()).unwrap_or(i64::MAX);
        entries.insert(
            draft_id.to_string(),
            Entry {
                id,
                kind,
                due_ms,
                covers,
                undo,
            },
        );
        Ok(Ticket {
            outbox: self,
            draft_id: draft_id.to_string(),
            id,
            undone: Some(undone),
            delay,
        })
    }

    /// Takes back what `draft_id` holds. False when nothing is held: it already went, or never was.
    pub fn undo(&self, draft_id: &str) -> bool {
        let held = self
            .entries
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(draft_id);
        match held {
            Some(entry) => {
                let _ = entry.undo.send(());
                true
            }
            None => false,
        }
    }

    /// Everything held now, soonest first.
    pub fn list(&self) -> Vec<HeldView> {
        let entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let mut list: Vec<HeldView> = entries
            .iter()
            .map(|(id, e)| HeldView {
                draft_id: id.clone(),
                kind: e.kind,
                due_ms: e.due_ms,
                covers: e.covers.clone(),
            })
            .collect();
        list.sort_by(|a, b| {
            a.due_ms
                .cmp(&b.due_ms)
                .then_with(|| a.draft_id.cmp(&b.draft_id))
        });
        list
    }

    /// Removes `draft_id`'s entry if it is still this ticket's. True when it was.
    fn release(&self, draft_id: &str, id: u64) -> bool {
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        if entries.get(draft_id).is_some_and(|e| e.id == id) {
            entries.remove(draft_id);
            true
        } else {
            false
        }
    }
}

/// A held action. Dropping it without waiting takes the hold back.
pub struct Ticket<'a> {
    outbox: &'a Outbox,
    draft_id: String,
    id: u64,
    undone: Option<oneshot::Receiver<()>>,
    delay: Duration,
}

impl Ticket<'_> {
    /// Waits out the hold. True: go ahead and do it. False: it was undone.
    pub async fn wait(mut self) -> bool {
        let Some(undone) = self.undone.take() else {
            return false;
        };
        tokio::select! {
            _ = tokio::time::sleep(self.delay) => {}
            _ = undone => return false,
        }
        // The wait ran out; an Undo racing it wins only if it took the entry first.
        self.outbox.release(&self.draft_id, self.id)
    }
}

impl Drop for Ticket<'_> {
    fn drop(&mut self) {
        // Released already when the wait ran out; otherwise the caller gave up on it.
        self.outbox.release(&self.draft_id, self.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const D: Duration = Duration::from_secs(5);

    #[tokio::test(start_paused = true)]
    async fn goes_once_the_wait_runs_out_and_is_no_longer_listed() {
        let outbox = Outbox::new();
        let ticket = outbox.hold("d1", &[], HeldKind::Send, 1_000, D).unwrap();
        assert_eq!(
            outbox.list(),
            vec![HeldView {
                draft_id: "d1".into(),
                kind: HeldKind::Send,
                due_ms: 6_000,
                covers: vec!["d1".into()]
            }]
        );
        assert!(ticket.wait().await);
        assert!(outbox.list().is_empty());
        assert!(!outbox.undo("d1"), "too late: it already went");
    }

    #[tokio::test(start_paused = true)]
    async fn undo_stops_it_and_frees_the_item_for_another_send() {
        let outbox = std::sync::Arc::new(Outbox::new());
        let waiter = {
            let outbox = outbox.clone();
            tokio::spawn(async move {
                outbox
                    .hold("d1", &[], HeldKind::Discard, 0, D)
                    .unwrap()
                    .wait()
                    .await
            })
        };
        tokio::time::sleep(Duration::from_secs(2)).await;
        assert!(outbox.undo("d1"));
        assert!(!waiter.await.unwrap());
        assert!(outbox.list().is_empty());
        assert!(outbox.hold("d1", &[], HeldKind::Send, 0, D).is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn one_hold_per_item() {
        let outbox = Outbox::new();
        let _first = outbox.hold("d1", &[], HeldKind::Send, 0, D).unwrap();
        assert_eq!(
            outbox.hold("d1", &[], HeldKind::Approve, 0, D).err(),
            Some(AlreadyHeld(HeldKind::Send))
        );
        assert!(outbox.hold("d2", &[], HeldKind::PostResult, 0, D).is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn send_all_covers_its_whole_thread() {
        let outbox = Outbox::new();
        let ticket = outbox
            .hold("d1", &["d1".into(), "d2".into()], HeldKind::SendAll, 0, D)
            .unwrap();
        assert_eq!(outbox.list()[0].covers, ["d1", "d2"]);
        assert_eq!(
            outbox.hold("d2", &[], HeldKind::Send, 0, D).err(),
            Some(AlreadyHeld(HeldKind::SendAll))
        );
        assert!(
            !outbox.undo("d2"),
            "Undo goes by the item that was sent from"
        );
        assert!(ticket.wait().await);
        assert!(outbox.hold("d2", &[], HeldKind::Send, 0, D).is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn a_dropped_ticket_gives_the_hold_back() {
        let outbox = Outbox::new();
        drop(outbox.hold("d1", &[], HeldKind::Answer, 0, D).unwrap());
        assert!(outbox.list().is_empty());
        assert!(!outbox.undo("d1"));
    }

    #[tokio::test(start_paused = true)]
    async fn lists_soonest_first() {
        let outbox = Outbox::new();
        let _b = outbox.hold("b", &[], HeldKind::Send, 2_000, D).unwrap();
        let _a = outbox.hold("a", &[], HeldKind::SendAll, 1_000, D).unwrap();
        let ids: Vec<_> = outbox.list().into_iter().map(|h| h.draft_id).collect();
        assert_eq!(ids, ["a", "b"]);
    }
}
