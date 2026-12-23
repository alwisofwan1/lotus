//! The clock and the fixed rules: asks each source what is new, and starts a run only when there
//! is something to tell.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};

use super::signal::{Signal, Verdict, WatchSource};
use super::{WatchConfig, KIND};
use crate::engine::{Engine, Submitted};
use crate::model::Automation;
use crate::store::Store;

pub const EVERY_MS: i64 = 60_000;
/// Each check looks this far behind the last one: search indexes lag, and a signal may be told to
/// wait. The store remembers what was told, so looking twice costs nothing.
const LOOK_BACK_MS: i64 = 30 * 60_000;
/// People write in bursts. A conversation is told once it has been quiet this long …
const QUIET_MS: i64 = 45_000;
/// … or once its first new message is this old, so a long burst is not held for ever.
const BURST_MS: i64 = 4 * 60_000;

/// How one watch is doing, for Settings.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WatchStatus {
    /// The last check that worked.
    pub checked_ms: Option<i64>,
    /// Why the newest check did not work.
    pub problem: Option<String>,
}

pub struct Watcher {
    store: Arc<Store>,
    sources: Vec<Arc<dyn WatchSource>>,
    /// When each automation was last asked. In memory: after a restart it is asked at once.
    asked: Mutex<HashMap<String, i64>>,
    problems: Mutex<HashMap<String, String>>,
}

impl Watcher {
    pub fn new(store: Arc<Store>, sources: Vec<Arc<dyn WatchSource>>) -> Self {
        Self { store, sources, asked: Mutex::default(), problems: Mutex::default() }
    }

    pub fn source(&self, id: &str) -> Option<&Arc<dyn WatchSource>> {
        self.sources.iter().find(|s| s.id() == id)
    }

    pub fn status(&self, automation_id: &str) -> WatchStatus {
        WatchStatus {
            checked_ms: self.store.schedule_cursor(automation_id).ok().flatten(),
            problem: lock(&self.problems).get(automation_id).cloned(),
        }
    }

    /// Called on the host's tick; asks only what is due. Returns how many runs started.
    pub async fn tick(&self, engine: &Engine, now_ms: i64) -> usize {
        let automations = match self.store.list_automations() {
            Ok(all) => all,
            Err(e) => {
                eprintln!("[automation] watch: {e}");
                return 0;
            }
        };
        let mut started = 0;
        for automation in automations.iter().filter(|a| a.enabled && a.action.kind == KIND) {
            if self.due(&automation.id, now_ms) && matches!(self.check(engine, automation, now_ms).await, Ok(true)) {
                started += 1;
            }
        }
        started
    }

    fn due(&self, automation_id: &str, now_ms: i64) -> bool {
        lock(&self.asked).get(automation_id).is_none_or(|last| now_ms - last >= EVERY_MS)
    }

    /// Checks `automation` now. `Ok(true)`: there was something to tell and a run started.
    pub async fn check(&self, engine: &Engine, automation: &Automation, now_ms: i64) -> Result<bool, String> {
        lock(&self.asked).insert(automation.id.clone(), now_ms);
        let result = self.look(engine, automation, now_ms).await;
        let mut problems = lock(&self.problems);
        match &result {
            Ok(_) => {
                problems.remove(&automation.id);
            }
            Err(e) => {
                // Said once, not every minute.
                if problems.insert(automation.id.clone(), e.clone()).as_ref() != Some(e) {
                    eprintln!("[automation] {}: {}", automation.name, crate::secrets::redact(e));
                }
            }
        }
        result
    }

    async fn look(&self, engine: &Engine, automation: &Automation, now_ms: i64) -> Result<bool, String> {
        let config: WatchConfig =
            serde_json::from_value(automation.action.config.clone()).map_err(|e| format!("unreadable settings: {e}"))?;
        let db = |e: crate::Error| e.to_string();
        let since = self.store.schedule_cursor(&automation.id).map_err(db)?.unwrap_or(now_ms).min(now_ms) - LOOK_BACK_MS;
        let (mut tell, mut failed) = (Vec::new(), Vec::new());
        for source in &self.sources {
            let Some(settings) = config.sources.get(source.id()) else { continue };
            // One source that fails takes nothing from the others.
            match self.news_of(source.as_ref(), settings, &automation.id, since, now_ms).await {
                Ok(signals) => tell.extend(signals),
                Err(e) => failed.push(e),
            }
        }
        if failed.is_empty() {
            // Only a check that read every source moves on; a failed one looks at the same time again.
            self.store.set_schedule_cursor(&automation.id, now_ms).map_err(db)?;
        }
        let started = self.start(engine, automation, tell).await?;
        if failed.is_empty() { Ok(started) } else { Err(failed.join("; ")) }
    }

    /// What `source` has for the user that no run was told before. Marks what it settles as seen.
    async fn news_of(&self, source: &dyn WatchSource, settings: &Value, automation_id: &str, since_ms: i64, now_ms: i64) -> Result<Vec<Signal>, String> {
        let db = |e: crate::Error| e.to_string();
        let mut new = Vec::new();
        for signal in source.find(settings, since_ms).await? {
            if !self.store.has_seen(automation_id, &signal.key).map_err(db)? {
                new.push(signal);
            }
        }
        let new = settled(new, now_ms);
        if new.is_empty() {
            return Ok(vec![]);
        }
        let keys: Vec<String> = new.iter().map(|s| s.key.clone()).collect();
        let mut tell = Vec::new();
        for (key, verdict) in keys.into_iter().zip(source.judge(new, now_ms).await?) {
            // `mark_seen` is `false` when a check running beside this one took it.
            match verdict {
                Verdict::Wait => {}
                Verdict::Drop(reason) => {
                    if self.store.mark_seen(automation_id, &key, now_ms).map_err(db)? {
                        eprintln!("[automation] watch {key}: not told, {reason}");
                    }
                }
                Verdict::Tell(signal) => {
                    if self.store.mark_seen(automation_id, &key, now_ms).map_err(db)? {
                        tell.push(signal);
                    }
                }
            }
        }
        Ok(tell)
    }

    async fn start(&self, engine: &Engine, automation: &Automation, tell: Vec<Signal>) -> Result<bool, String> {
        let signals = merged(tell);
        let Some(newest) = signals.iter().max_by_key(|s| s.at_ms) else { return Ok(false) };
        let key = format!("watch@{}", newest.key);
        match engine.submit(&automation.id, &key, json!({ "signals": signals })).await {
            Ok(Submitted::Started { .. }) => Ok(true),
            Ok(Submitted::Duplicate { .. }) => Ok(false),
            Err(e) => Err(e.to_string()),
        }
    }
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn group(s: &Signal) -> (String, String) {
    (s.conversation.clone(), s.person.clone())
}

/// `signals` without the conversations where somebody is still typing.
fn settled(signals: Vec<Signal>, now_ms: i64) -> Vec<Signal> {
    let mut span: HashMap<(String, String), (i64, i64)> = HashMap::new();
    for s in &signals {
        let (first, last) = span.entry(group(s)).or_insert((s.at_ms, s.at_ms));
        *first = s.at_ms.min(*first);
        *last = s.at_ms.max(*last);
    }
    signals
        .into_iter()
        .filter(|s| {
            let (first, last) = span[&group(s)];
            now_ms - last >= QUIET_MS || now_ms - first >= BURST_MS
        })
        .collect()
}

/// One signal per person and conversation: the texts in order, everything else from the newest,
/// so a reply lands at the end of the talk. Oldest conversation first.
fn merged(mut signals: Vec<Signal>) -> Vec<Signal> {
    signals.sort_by_key(|s| s.at_ms);
    let mut out: Vec<Signal> = Vec::new();
    for signal in signals {
        match out.iter_mut().find(|s| group(s) == group(&signal)) {
            Some(earlier) => {
                let text = format!("{}\n{}", earlier.text, signal.text);
                *earlier = Signal { text, ..signal };
            }
            None => out.push(signal),
        }
    }
    out
}
