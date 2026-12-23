//! What the user did with a story. Each tool works once: a second click, a second window or a
//! restart never sends the same answer twice, and a finished tool stays folded.

use std::collections::{BTreeMap, HashSet};
use std::future::Future;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::action::signals_of;
use super::signal::Signal;
use crate::store::Store;

/// A kind of thing done about one signal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Deed {
    Reply,
    React,
    Task,
    /// "Not needed": put away, nothing left Lotus.
    Skip,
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
        Ok(draft.and_then(|d| serde_json::from_value(d.content[FIELD].clone()).ok()).unwrap_or_default())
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
        let payload = self.store.run_payload(run_id).map_err(|e| e.to_string())?.ok_or("this story is no longer kept")?;
        let signal = signals_of(&payload).into_iter().find(|s| s.key == signal_key).ok_or("this message is not part of the story")?;
        let left = act(signal).await?;
        self.record(run_id, signal_key, deed, left)
    }

    fn record(&self, run_id: &str, signal_key: &str, deed: Deed, left: Value) -> Result<Outcomes, String> {
        // Two deeds of one story may end together: read and write under one lock.
        let _lock = self.jobs();
        let draft = self.store.draft_for_run(run_id).map_err(|e| e.to_string())?.ok_or("done, but the story is gone")?;
        let mut outcomes: Outcomes = serde_json::from_value(draft.content[FIELD].clone()).unwrap_or_default();
        outcomes.entry(signal_key.into()).or_default().insert(deed, left);
        let mut content = draft.content;
        content[FIELD] = json!(outcomes);
        self.store.update_result_content(&draft.id, &content).map_err(|e| e.to_string())?;
        Ok(outcomes)
    }
}
