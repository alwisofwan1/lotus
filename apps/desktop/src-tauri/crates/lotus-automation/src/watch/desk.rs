//! What the user did with a story. Each tool works once: a second click, a second window or a
//! restart never sends the same answer twice, and a finished tool stays folded.

use std::collections::{BTreeMap, HashSet};
use std::future::Future;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::action::signals_of;
use super::reminder::{latest_ms, PROMISE_AHEAD_MS};
use super::signal::Signal;
use crate::store::{ReminderState, Store};

/// A kind of thing done about one signal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Deed {
    Reply,
    React,
    Task,
    /// "Not needed": put away, nothing left Lotus.
    Skip,
    /// When LotusBot tells it again. Unlike the others it can change; the store keeps it.
    Remind,
}

/// Signal key → what was done about it, with what each deed left behind (the text sent, the task made).
pub type Outcomes = BTreeMap<String, BTreeMap<Deed, Value>>;

/// Outcomes live in the run's stored result, beside the story they belong to.
const FIELD: &str = "outcomes";

pub struct StoryDesk {
    store: Arc<Store>,
    /// Being done right now, so two quick clicks are one.
    busy: Mutex<HashSet<Job>>,
}

type Job = (String, String, Deed);

/// Frees its job when the deed ends, however it ends.
struct Busy<'a>(&'a StoryDesk, Job);

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.jobs().remove(&self.1);
    }
}

impl StoryDesk {
    pub fn new(store: Arc<Store>) -> Self {
        Self { store, busy: Mutex::default() }
    }

    fn jobs(&self) -> std::sync::MutexGuard<'_, HashSet<Job>> {
        self.busy.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn outcomes(&self, run_id: &str) -> Result<Outcomes, String> {
        let draft = self.store.draft_for_run(run_id).map_err(|e| e.to_string())?;
        let mut outcomes: Outcomes = draft.and_then(|d| serde_json::from_value(d.content[FIELD].clone()).ok()).unwrap_or_default();
        for r in self.store.reminders_of(run_id).map_err(|e| e.to_string())? {
            outcomes.entry(r.signal).or_default().insert(Deed::Remind, json!({ "atMs": r.at_ms, "state": r.state, "wroteMs": r.wrote_ms }));
        }
        Ok(outcomes)
    }

    fn signal(&self, run_id: &str, signal_key: &str) -> Result<Signal, String> {
        let payload = self.store.run_payload(run_id).map_err(|e| e.to_string())?.ok_or("this story is no longer kept")?;
        signals_of(&payload).into_iter().find(|s| s.key == signal_key).ok_or_else(|| "this message is not part of the story".into())
    }

    /// Reminds the user of the message at `at_ms`, in place of any earlier time.
    pub fn remind(&self, run_id: &str, signal_key: &str, at_ms: i64, now_ms: i64) -> Result<Outcomes, String> {
        if at_ms <= now_ms {
            return Err("that time has passed".into());
        }
        if at_ms > latest_ms(now_ms) {
            return Err("that is more than a year away".into());
        }
        self.signal(run_id, signal_key)?;
        self.store.set_reminder(run_id, signal_key, at_ms, now_ms).map_err(|e| e.to_string())?;
        self.outcomes(run_id)
    }

    /// The user wants no reminder after all.
    pub fn forget(&self, run_id: &str, signal_key: &str) -> Result<Outcomes, String> {
        self.store.settle_reminder(run_id, signal_key, ReminderState::Cancelled, None).map_err(|e| e.to_string())?;
        self.outcomes(run_id)
    }

    /// The user answered. An answer that promises a later time is reminded of then; any other one
    /// settles the message, so an earlier reminder goes.
    pub fn answered(&self, run_id: &str, signal_key: &str, promised_ms: Option<i64>, now_ms: i64) -> Result<(), String> {
        let at = promised_ms.filter(|at| (now_ms + PROMISE_AHEAD_MS..=latest_ms(now_ms)).contains(at));
        match at {
            Some(at) => self.store.set_reminder(run_id, signal_key, at, now_ms),
            None => self.store.drop_reminder(run_id, signal_key),
        }
        .map_err(|e| e.to_string())
    }

    /// Does `act` on the signal, unless `deed` was done before; then nothing happens and the
    /// outcomes say so. What `act` returns is kept. A failed `act` can be tried again.
    pub async fn once<F, Fut>(&self, run_id: &str, signal_key: &str, deed: Deed, act: F) -> Result<Outcomes, String>
    where
        F: FnOnce(Signal) -> Fut,
        Fut: Future<Output = Result<Value, String>>,
    {
        let job: Job = (run_id.into(), signal_key.into(), deed);
        if !self.jobs().insert(job.clone()) {
            return Err("this is being done already".into());
        }
        let _busy = Busy(self, job);
        let done = self.outcomes(run_id)?;
        if done.get(signal_key).is_some_and(|d| d.contains_key(&deed)) {
            return Ok(done);
        }
        let left = act(self.signal(run_id, signal_key)?).await?;
        self.record(run_id, signal_key, deed, left)?;
        self.outcomes(run_id)
    }

    fn record(&self, run_id: &str, signal_key: &str, deed: Deed, left: Value) -> Result<(), String> {
        // Two deeds of one story may end together: read and write under one lock.
        let _lock = self.jobs();
        let draft = self.store.draft_for_run(run_id).map_err(|e| e.to_string())?.ok_or("done, but the story is gone")?;
        let mut outcomes: Outcomes = serde_json::from_value(draft.content[FIELD].clone()).unwrap_or_default();
        outcomes.entry(signal_key.into()).or_default().insert(deed, left);
        let mut content = draft.content;
        content[FIELD] = json!(outcomes);
        self.store.update_result_content(&draft.id, &content).map_err(|e| e.to_string())?;
        Ok(())
    }
}
