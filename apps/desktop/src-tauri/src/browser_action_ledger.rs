//! Browser actions sent with an idempotency key run at most once (audit G4).
//!
//! A click that timed out may still have happened. Without a key, the client's retry clicks a
//! second time. With one, the retry gets what the first attempt got: its result when it finished,
//! its wait while it runs, and an honest "result unknown" when it reached the page but no answer
//! came back. An attempt that stopped before it reached the page leaves no trace, so a retry runs.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::http::StatusCode;
use tokio::sync::watch;

/// How long a key is remembered.
pub const KEEP_FOR: Duration = Duration::from_secs(600);
const MAX_ENTRIES: usize = 512;
/// Longest key a client may send.
pub const MAX_KEY_LEN: usize = 128;

pub type Outcome<T> = Result<T, (StatusCode, String)>;

type Key = (String, String);

struct Entry<T> {
    outcome: watch::Receiver<Option<Outcome<T>>>,
    at: Instant,
}

pub struct ActionLedger<T> {
    entries: Arc<Mutex<HashMap<Key, Entry<T>>>>,
}

impl<T> Default for ActionLedger<T> {
    fn default() -> Self {
        Self { entries: Arc::new(Mutex::new(HashMap::new())) }
    }
}

impl<T> Clone for ActionLedger<T> {
    fn clone(&self) -> Self {
        Self { entries: Arc::clone(&self.entries) }
    }
}

impl<T> std::fmt::Debug for ActionLedger<T> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("ActionLedger")
    }
}

/// What [`ActionLedger::claim`] found for a key.
pub enum Claim<T: Clone> {
    /// First use: run the action, then [`Ticket::finish`].
    First(Ticket<T>),
    /// Seen before: [`outcome_of`] gives what the first attempt got.
    Seen(watch::Receiver<Option<Outcome<T>>>),
}

impl<T: Clone> ActionLedger<T> {
    /// Claims `key` within `scope` (the terminal), so two terminals never share keys.
    pub fn claim(&self, scope: &str, key: &str) -> Claim<T> {
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        entries.retain(|_, entry| now.duration_since(entry.at) < KEEP_FOR);
        let key = (scope.to_string(), key.to_string());
        if let Some(entry) = entries.get(&key) {
            return Claim::Seen(entry.outcome.clone());
        }
        if entries.len() >= MAX_ENTRIES {
            if let Some(oldest) = entries.iter().min_by_key(|(_, e)| e.at).map(|(k, _)| k.clone()) {
                entries.remove(&oldest);
            }
        }
        let (tx, rx) = watch::channel(None);
        entries.insert(key.clone(), Entry { outcome: rx, at: now });
        Claim::First(Ticket { ledger: self.clone(), key, tx: Some(tx), dispatched: false })
    }

    fn forget(&self, key: &Key) {
        self.entries.lock().unwrap_or_else(|e| e.into_inner()).remove(key);
    }
}

/// The first attempt's hold on a key. Dropped unfinished (the client went away mid-action), it
/// records what is known: "unknown" once the action reached the page, nothing before.
pub struct Ticket<T: Clone> {
    ledger: ActionLedger<T>,
    key: Key,
    tx: Option<watch::Sender<Option<Outcome<T>>>>,
    dispatched: bool,
}

impl<T: Clone> Ticket<T> {
    /// The action has been handed to the page: from here on it may have run.
    pub fn dispatched(&mut self) {
        self.dispatched = true;
    }

    pub fn finish(mut self, outcome: &Outcome<T>) {
        let Some(tx) = self.tx.take() else { return };
        let recorded = match outcome {
            Ok(_) => outcome.clone(),
            Err(_) if self.dispatched => Err(result_unknown()),
            Err(error) => {
                self.ledger.forget(&self.key);
                Err(error.clone())
            }
        };
        tx.send_replace(Some(recorded));
    }
}

impl<T: Clone> Drop for Ticket<T> {
    fn drop(&mut self) {
        let Some(tx) = self.tx.take() else { return };
        let recorded = if self.dispatched {
            result_unknown()
        } else {
            self.ledger.forget(&self.key);
            (
                StatusCode::SERVICE_UNAVAILABLE,
                "The first attempt stopped before it reached the page. Retry it.".to_string(),
            )
        };
        tx.send_replace(Some(Err(recorded)));
    }
}

pub fn result_unknown() -> (StatusCode, String) {
    (
        StatusCode::CONFLICT,
        "This action already reached the page once, and its result is not known. Take a snapshot \
         to see the page before you try again; a new try needs a new key."
            .to_string(),
    )
}

/// What the first attempt with this key got, waiting up to `budget` while it still runs.
pub async fn outcome_of<T: Clone>(
    mut outcome: watch::Receiver<Option<Outcome<T>>>,
    budget: Duration,
) -> Outcome<T> {
    match tokio::time::timeout(budget, outcome.wait_for(Option::is_some)).await {
        Ok(Ok(value)) => value.clone().unwrap_or_else(|| Err(result_unknown())),
        Ok(Err(_)) => Err(result_unknown()),
        Err(_) => Err((
            StatusCode::GATEWAY_TIMEOUT,
            "The first attempt of this action is still running. Ask again with the same key."
                .to_string(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WAIT: Duration = Duration::from_millis(200);

    fn first(claim: Claim<u32>) -> Ticket<u32> {
        match claim {
            Claim::First(ticket) => ticket,
            Claim::Seen(_) => panic!("expected a first claim"),
        }
    }

    fn seen(claim: Claim<u32>) -> watch::Receiver<Option<Outcome<u32>>> {
        match claim {
            Claim::Seen(rx) => rx,
            Claim::First(_) => panic!("expected the key to be known"),
        }
    }

    #[tokio::test]
    async fn a_retry_gets_the_first_result_instead_of_running_again() {
        let ledger = ActionLedger::default();
        let mut ticket = first(ledger.claim("term-1", "k1"));
        ticket.dispatched();
        ticket.finish(&Ok(7));
        assert_eq!(outcome_of(seen(ledger.claim("term-1", "k1")), WAIT).await, Ok(7));
    }

    #[tokio::test]
    async fn a_retry_while_the_first_runs_waits_for_it() {
        let ledger = ActionLedger::default();
        let mut ticket = first(ledger.claim("term-1", "k1"));
        let waiting = tokio::spawn(outcome_of(seen(ledger.claim("term-1", "k1")), WAIT));
        ticket.dispatched();
        ticket.finish(&Ok(3));
        assert_eq!(waiting.await.unwrap(), Ok(3));
    }

    #[tokio::test]
    async fn an_action_that_reached_the_page_without_an_answer_is_not_run_twice() {
        let ledger = ActionLedger::default();
        let mut ticket = first(ledger.claim("term-1", "k1"));
        ticket.dispatched();
        ticket.finish(&Err((StatusCode::GATEWAY_TIMEOUT, "slow".into())));
        let (status, _) = outcome_of(seen(ledger.claim("term-1", "k1")), WAIT).await.unwrap_err();
        assert_eq!(status, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn an_action_that_never_reached_the_page_can_run_again() {
        let ledger = ActionLedger::<u32>::default();
        let ticket = first(ledger.claim("term-1", "k1"));
        ticket.finish(&Err((StatusCode::FORBIDDEN, "denied".into())));
        first(ledger.claim("term-1", "k1"));
    }

    #[tokio::test]
    async fn a_dropped_attempt_records_only_what_is_known() {
        let ledger = ActionLedger::<u32>::default();
        let mut ticket = first(ledger.claim("term-1", "sent"));
        ticket.dispatched();
        drop(ticket);
        let (status, _) = outcome_of(seen(ledger.claim("term-1", "sent")), WAIT).await.unwrap_err();
        assert_eq!(status, StatusCode::CONFLICT);

        drop(first(ledger.claim("term-1", "not-sent")));
        first(ledger.claim("term-1", "not-sent"));
    }

    #[tokio::test]
    async fn keys_are_per_terminal() {
        let ledger = ActionLedger::<u32>::default();
        first(ledger.claim("term-1", "k1")).finish(&Ok(1));
        first(ledger.claim("term-2", "k1"));
    }

    #[tokio::test]
    async fn a_waiting_retry_gives_up_after_its_budget() {
        let ledger = ActionLedger::<u32>::default();
        let _running = first(ledger.claim("term-1", "k1"));
        let (status, _) =
            outcome_of(seen(ledger.claim("term-1", "k1")), Duration::from_millis(20)).await.unwrap_err();
        assert_eq!(status, StatusCode::GATEWAY_TIMEOUT);
    }
}
