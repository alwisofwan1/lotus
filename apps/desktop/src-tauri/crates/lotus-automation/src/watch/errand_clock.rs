//! Tells an errand when its time comes, or when what it waits for happened (ADR-0072).
//!
//! What is due becomes a run of the watch's own action, so its story has the same tools and the
//! same desk as any other. Unlike a [reminder](super::reminder), an errand is never kept quiet
//! because the user wrote to the person: the day itself is what counts.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::errand::{local, Errand, ErrandState, Errands, Nudge, NudgeKind, Occasion, MINUTE};
use super::lookout::{Lookout, News, Wait};
use super::signal::Signal;
use super::{new_watch, WatchConfig, Watcher, KIND};
use crate::engine::{Engine, Submitted};
use crate::store::Store;

/// How often a [`Lookout`] is asked about one errand.
const LOOK_EVERY_MS: i64 = 2 * MINUTE;
/// What the user writes this soon after the request belongs to it.
const SAME_TALK_MS: i64 = 5 * MINUTE;

/// One errand to tell, as the run is handed it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DueErrand {
    pub errand: Errand,
    pub nudge: Nudge,
    pub talked: Option<Talked>,
}

/// When the user last wrote to the person who asked, as far as it is worth a word.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Talked {
    Today,
    Yesterday,
}

impl DueErrand {
    /// Those in a run's payload; none for a run about messages.
    pub fn of(payload: &Value) -> Vec<Self> {
        serde_json::from_value(payload["errands"].clone()).unwrap_or_default()
    }
}

pub struct ErrandClock {
    store: Arc<Store>,
    errands: Errands,
    lookouts: Vec<Arc<dyn Lookout>>,
    /// The watch to make, switched off, for a user who has none: a story needs one to come from.
    fallback: WatchConfig,
    /// When each waiting errand was last looked at, and the last thing that went wrong with it.
    looked: Mutex<HashMap<String, (i64, Option<String>)>>,
}

impl ErrandClock {
    pub fn new(store: Arc<Store>, errands: Errands, lookouts: Vec<Arc<dyn Lookout>>, fallback: WatchConfig) -> Self {
        Self { store, errands, lookouts, fallback, looked: Mutex::default() }
    }

    /// Called on the host's tick. Returns how many errands were told.
    pub async fn tick(&self, engine: &Engine, watcher: &Watcher, now_ms: i64) -> usize {
        let open = self.errands.open().unwrap_or_else(|e| {
            eprintln!("[automation] errands: {e}");
            vec![]
        });
        let mut due = Vec::new();
        for errand in open {
            let errand = match &errand.occasion {
                Occasion::Event(wait) if errand.news.is_none() => match self.look(&errand, wait, now_ms).await {
                    Some(news) => {
                        let kept = self.errands.change(&errand.id, |e| {
                            e.happened(news, now_ms);
                            Ok(())
                        });
                        let Ok(errand) = kept else { continue };
                        errand
                    }
                    None => continue,
                },
                _ => errand,
            };
            if let Some(nudge) = errand.due(now_ms) {
                let talked = self.talked(watcher, &errand, nudge, now_ms).await;
                due.push(DueErrand { errand, nudge, talked });
            } else if errand.over(now_ms, self.errands.timezone()) {
                let _ = self.errands.change(&errand.id, |e| {
                    e.state = ErrandState::Done;
                    Ok(())
                });
            }
        }
        if due.is_empty() {
            return 0;
        }
        self.tell(engine, due, now_ms).await.unwrap_or_else(|e| {
            eprintln!("[automation] errands: {e}");
            0
        })
    }

    async fn look(&self, errand: &Errand, wait: &Wait, now_ms: i64) -> Option<News> {
        let before = self.looked().get(&errand.id).cloned();
        if before.as_ref().is_some_and(|(at, _)| now_ms - at < LOOK_EVERY_MS) {
            return None;
        }
        let expired = (now_ms >= wait.until_ms).then_some(News::Expired);
        let found = match self.lookouts.iter().find(|l| l.id() == wait.source) {
            Some(lookout) => lookout.look(wait, errand.created_ms).await,
            None => Err(format!("nothing looks at {}", wait.source)),
        };
        let problem = found.as_ref().err().cloned();
        // Said once, not every two minutes.
        if let Some(e) = problem.as_ref().filter(|e| before.and_then(|(_, p)| p).as_ref() != Some(e)) {
            eprintln!("[automation] waiting for {}: {}", wait.target, crate::secrets::redact(e));
        }
        let news = found.ok().flatten().or(expired);
        if news.is_some() {
            self.looked().remove(&errand.id);
        } else {
            self.looked().insert(errand.id.clone(), (now_ms, problem));
        }
        news
    }

    fn looked(&self) -> std::sync::MutexGuard<'_, HashMap<String, (i64, Option<String>)>> {
        self.looked.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Only for the day itself, where "you spoke yesterday" helps to remember what was said last.
    async fn talked(&self, watcher: &Watcher, errand: &Errand, nudge: Nudge, now_ms: i64) -> Option<Talked> {
        let signal = errand.signal.as_ref().filter(|_| nudge.kind == NudgeKind::Morning)?;
        let source = watcher.source(&signal.source)?;
        let midnight = |days: i64| {
            let tz = self.errands.timezone();
            let time = local(now_ms, tz)?.time();
            let since_midnight = i64::from(chrono::Timelike::num_seconds_from_midnight(&time)) * 1_000;
            Some((now_ms - since_midnight - days * 24 * 60 * MINUTE).max(errand.created_ms + SAME_TALK_MS))
        };
        for (days, talked) in [(0, Talked::Today), (1, Talked::Yesterday)] {
            // A place that does not answer costs this one sentence, never the reminder.
            if source.wrote_since(signal, midnight(days)?).await.ok()?.is_some() {
                return Some(talked);
            }
        }
        None
    }

    /// All that is due now, as one story.
    async fn tell(&self, engine: &Engine, due: Vec<DueErrand>, now_ms: i64) -> Result<usize, String> {
        let automation_id = self.automation(now_ms)?;
        let Some(first) = due.first() else { return Ok(0) };
        let key = format!("errand@{}:{}:{}", first.errand.id, json!(first.nudge.kind).as_str().unwrap_or_default(), first.nudge.at_ms);
        let mut signals: Vec<&Signal> = Vec::new();
        for signal in due.iter().filter_map(|d| d.errand.signal.as_ref()) {
            if !signals.iter().any(|s| s.key == signal.key) {
                signals.push(signal);
            }
        }
        let told = match engine.submit(&automation_id, &key, json!({ "signals": signals, "errands": due })).await {
            Ok(Submitted::Started { .. }) => &due[..],
            // Told just before the last shutdown, maybe without the others: they go at the next tick.
            Ok(Submitted::Duplicate { .. }) => &due[..1],
            Err(e) => return Err(e.to_string()),
        };
        for d in told {
            self.errands.change(&d.errand.id, |e| {
                e.told(now_ms);
                Ok(())
            })?;
        }
        Ok(told.len())
    }

    fn automation(&self, now_ms: i64) -> Result<String, String> {
        let all = self.store.list_automations().map_err(|e| e.to_string())?;
        if let Some(a) = all.into_iter().find(|a| a.action.kind == KIND) {
            return Ok(a.id);
        }
        self.store.create_automation_off(new_watch(&self.fallback)?, now_ms).map(|a| a.id).map_err(|e| e.to_string())
    }
}
