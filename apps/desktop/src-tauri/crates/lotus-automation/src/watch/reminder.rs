//! Telling a message again at a time the user promised or picked (ADR-0072).
//!
//! [`Reminders`] is the clock. A due reminder becomes a run of the watch's own action, so its story
//! has the same tools and the same desk. [`compose`] writes the words: fixed ones around what the
//! writer left in [`FollowUp`](super::story::FollowUp), so no model is called and none can fail.

use std::collections::{BTreeMap, HashMap};
use std::sync::{Arc, Mutex};

use chrono::TimeZone;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::action::signals_of;
use super::desk::{Deed, StoryDesk};
use super::signal::Signal;
use super::story::{Block, Choice, Lang, Part, SignalView, Story, VERSION};
use super::{cut, Watcher};
use crate::engine::{Engine, Submitted};
use crate::store::{Reminder, ReminderState, Store};

const MINUTE: i64 = 60_000;
/// An answer for "in a moment" needs no reminder.
pub const PROMISE_AHEAD_MS: i64 = 5 * MINUTE;
/// What the user writes this soon after asking is still the same talk, not news about it.
const SAME_TALK_MS: i64 = 5 * MINUTE;
/// The host looks every 30 seconds, so later than this means that Lotus did not run.
pub(super) const LATE_MS: i64 = 3 * MINUTE;
/// At start a source may not be connected yet. After this long the user is reminded anyway.
const SOURCE_WAIT_MS: i64 = 2 * MINUTE;
const SAID_CHARS: usize = 160;
const QUOTE_CHARS: usize = 1_500;

/// The furthest time a reminder may have.
pub fn latest_ms(now_ms: i64) -> i64 {
    now_ms + 366 * 24 * 60 * MINUTE
}

/// One thing to remind of, as the run is handed it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Due {
    pub signal: String,
    pub at_ms: i64,
    /// The answer that made the promise; `None`: the user only asked to be reminded.
    pub said: Option<String>,
    pub lang: Lang,
    /// How the message was first told.
    pub part: Part,
}

impl Due {
    /// Those in a run's payload; none for a run about new messages.
    pub fn of(payload: &Value) -> Vec<Self> {
        serde_json::from_value(payload["reminders"].clone()).unwrap_or_default()
    }
}

/// A due reminder with all that its story needs.
struct Ready {
    reminder: Reminder,
    automation_id: String,
    signal: Signal,
    due: Due,
}

pub struct Reminders {
    store: Arc<Store>,
    /// Reminders held because their source did not answer, and since when.
    held: Mutex<HashMap<(String, String), i64>>,
}

impl Reminders {
    pub fn new(store: Arc<Store>) -> Self {
        Self { store, held: Mutex::default() }
    }

    /// Called on the host's tick. Returns how many reminders were settled: told, or not needed.
    pub async fn tick(&self, engine: &Engine, watcher: &Watcher, now_ms: i64) -> usize {
        let due = self.store.due_reminders(now_ms).unwrap_or_else(|e| {
            eprintln!("[automation] reminders: {e}");
            vec![]
        });
        let mut settled = 0;
        // Those that come due together are told together, per watch.
        let mut tell: BTreeMap<String, Vec<Ready>> = BTreeMap::new();
        for reminder in due {
            let Some(ready) = self.ready(reminder.clone()) else {
                // Its story is gone, so there is nothing left to say.
                settled += usize::from(self.settle(&reminder, ReminderState::Cancelled, None));
                continue;
            };
            match self.news(watcher, &ready, now_ms).await {
                News::Wrote(at) => settled += usize::from(self.settle(&ready.reminder, ReminderState::Answered, Some(at))),
                News::None => tell.entry(ready.automation_id.clone()).or_default().push(ready),
                News::Unknown => {}
            }
        }
        for (automation_id, ready) in tell {
            settled += self.tell(engine, &automation_id, ready).await;
        }
        settled
    }

    fn settle(&self, r: &Reminder, state: ReminderState, wrote_ms: Option<i64>) -> bool {
        self.held().remove(&(r.run_id.clone(), r.signal.clone()));
        self.store.settle_reminder(&r.run_id, &r.signal, state, wrote_ms).unwrap_or_else(|e| {
            eprintln!("[automation] reminders: {e}");
            false
        })
    }

    fn held(&self) -> std::sync::MutexGuard<'_, HashMap<(String, String), i64>> {
        self.held.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn ready(&self, reminder: Reminder) -> Option<Ready> {
        let run = self.store.get_run(&reminder.run_id).ok()??;
        let payload = self.store.run_payload(&reminder.run_id).ok()??;
        let signal = signals_of(&payload).into_iter().find(|s| s.key == reminder.signal)?;
        let told_before = Due::of(&payload).into_iter().find(|d| d.signal == reminder.signal);
        let due = match told_before {
            // Reminded again: it still goes back to the first story.
            Some(before) => Due { at_ms: reminder.at_ms, ..before },
            None => {
                let draft = self.store.draft_for_run(&reminder.run_id).ok()??;
                let story: Story = serde_json::from_value(draft.content["story"].clone()).ok()?;
                let part = story.parts.into_iter().find(|p| p.signal.as_ref() == Some(&reminder.signal))?;
                let outcomes = StoryDesk::new(Arc::clone(&self.store)).outcomes(&reminder.run_id).unwrap_or_default();
                let said = outcomes.get(&reminder.signal).and_then(|d| d.get(&Deed::Reply)?["text"].as_str().map(str::to_string));
                Due { signal: reminder.signal.clone(), at_ms: reminder.at_ms, said, lang: story.lang, part }
            }
        };
        Some(Ready { automation_id: run.automation_id, reminder, signal, due })
    }

    /// Whether the user wrote to the person since they asked to be reminded.
    async fn news(&self, watcher: &Watcher, ready: &Ready, now_ms: i64) -> News {
        let Some(source) = watcher.source(&ready.signal.source) else { return News::None };
        match source.wrote_since(&ready.signal, ready.reminder.set_ms + SAME_TALK_MS).await {
            Ok(Some(at)) => News::Wrote(at),
            Ok(None) => News::None,
            Err(e) => {
                let key = (ready.reminder.run_id.clone(), ready.reminder.signal.clone());
                let since = *self.held().entry(key).or_insert(now_ms);
                if now_ms - since < SOURCE_WAIT_MS {
                    return News::Unknown;
                }
                eprintln!("[automation] reminding without a last look: {}", crate::secrets::redact(&e));
                News::None
            }
        }
    }

    async fn tell(&self, engine: &Engine, automation_id: &str, ready: Vec<Ready>) -> usize {
        let Some(first) = ready.first() else { return 0 };
        let key = format!("remind@{}:{}:{}", first.reminder.run_id, first.reminder.signal, first.reminder.at_ms);
        let mut signals: Vec<&Signal> = Vec::new();
        let mut dues: Vec<&Due> = Vec::new();
        for r in &ready {
            // One message may wait in two stories: told once.
            if !dues.iter().any(|d| d.signal == r.due.signal) {
                signals.push(&r.signal);
                dues.push(&r.due);
            }
        }
        let told = match engine.submit(automation_id, &key, json!({ "signals": signals, "reminders": dues })).await {
            Ok(Submitted::Started { .. }) => &ready[..],
            // Told just before the last shutdown, maybe without the others: they go at the next tick.
            Ok(Submitted::Duplicate { .. }) => &ready[..1],
            Err(e) => {
                eprintln!("[automation] reminders: {e}");
                return 0;
            }
        };
        told.iter().filter(|r| self.settle(&r.reminder, ReminderState::Told, None)).count()
    }
}

enum News {
    Wrote(i64),
    None,
    /// The source did not say; ask again at the next tick.
    Unknown,
}

/// The reminder's story: one thing in one paragraph, or several under one opening line.
pub fn compose(dues: &[Due], signals: &[Signal], now_ms: i64, tz: chrono_tz::Tz) -> Story {
    let lang = dues.first().map(|d| d.lang).unwrap_or_default();
    let words = Words { lang, now_ms, tz };
    let told: Vec<(&Due, &Signal)> = dues.iter().filter_map(|d| Some((d, signals.iter().find(|s| s.key == d.signal)?))).collect();
    let part = |due: &Due, text: String, signal: &Signal| Part { signal: Some(due.signal.clone()), text, blocks: blocks(due, signal, &words), follow_up: None };
    let (lead, parts) = match told[..] {
        [(due, signal)] => {
            let start = format!("{} {}", words.opening(due), words.body(due, signal));
            let limit = deadline(due);
            let lead = format!("{start}{}", limit.map(|d| words.limit(d)).unwrap_or_default());
            (lead, vec![part(due, format!("{start}{}", limit.map(|d| words.limit_and_left(d)).unwrap_or_default()), signal)])
        }
        _ => {
            let people: Vec<&str> = told.iter().map(|(_, s)| s.person.as_str()).collect();
            let opening = Part { signal: None, text: words.several(told.len()), blocks: vec![], follow_up: None };
            let each = told.iter().map(|(due, signal)| {
                let late = if words.late(due) { words.should_have(due) } else { String::new() };
                part(due, format!("{}{}{late}", words.body(due, signal), deadline(due).map(|d| words.limit_and_left(d)).unwrap_or_default()), signal)
            });
            (words.several_from(&people), std::iter::once(opening).chain(each).collect())
        }
    };
    let views = told.iter().map(|(_, s)| SignalView { quote: cut(&s.text, QUOTE_CHARS), ..SignalView::from(*s) }).collect();
    Story { version: VERSION, at: now_ms, lang, lead, needs_you: told.len(), more: 0, reminder: true, signals: views, parts }
}

fn deadline(due: &Due) -> Option<i64> {
    due.part.blocks.iter().find_map(|b| match b {
        Block::Deadline { due_ms, .. } => Some(*due_ms),
        _ => None,
    })
}

/// After a promise: how did it go? Before any answer: the first story's tools, as far as they still hold.
fn blocks(due: &Due, signal: &Signal, words: &Words) -> Vec<Block> {
    let now = words.now_ms;
    let passed = deadline(due).is_some_and(|d| d <= now);
    let mut out: Vec<Block> = Vec::new();
    for block in &due.part.blocks {
        match block {
            Block::Deadline { due_ms, .. } if *due_ms <= now => {}
            Block::Deadline { .. } => out.push(block.clone()),
            _ if due.said.is_some() => {}
            Block::Reply { ask, choices } => {
                let choices: Vec<Choice> = choices.iter().filter(|c| c.at_ms.is_none_or(|at| at > now)).cloned().collect();
                if !choices.is_empty() {
                    out.push(Block::Reply { ask: ask.clone(), choices });
                }
            }
            other => out.push(other.clone()),
        }
    }
    if let (Some(_), Some(next)) = (&due.said, &due.part.follow_up) {
        let sorry = (passed && !next.late.is_empty()).then(|| Choice::plain(&words.say_sorry(&signal.person), &next.late));
        let choices: Vec<Choice> = sorry.into_iter().chain(next.results.iter().cloned()).collect();
        if !choices.is_empty() {
            out.push(Block::Reply { ask: Some(words.how_did_it_go()), choices });
        }
    }
    out
}

/// LotusBot's fixed words for a reminder.
pub(super) struct Words {
    pub(super) lang: Lang,
    pub(super) now_ms: i64,
    pub(super) tz: chrono_tz::Tz,
}

impl Words {
    pub(super) fn say(&self, en: impl Into<String>, id: impl Into<String>) -> String {
        match self.lang {
            Lang::En => en.into(),
            Lang::Id => id.into(),
        }
    }

    /// "at 14:30", with its day when that is not today.
    pub(super) fn at(&self, ms: i64) -> String {
        let local = |ms| self.tz.timestamp_millis_opt(ms).single();
        let (Some(at), Some(now)) = (local(ms), local(self.now_ms)) else { return String::new() };
        let time = at.format("%H:%M");
        match (now.date_naive() - at.date_naive()).num_days() {
            0 => self.say(format!("at {time}"), format!("jam {time}")),
            1 => self.say(format!("yesterday at {time}"), format!("kemarin jam {time}")),
            -1 => self.say(format!("tomorrow at {time}"), format!("besok jam {time}")),
            _ => {
                let day = at.format("%d/%m");
                self.say(format!("on {day} at {time}"), format!("tanggal {day} jam {time}"))
            }
        }
    }

    fn late(&self, due: &Due) -> bool {
        self.now_ms - due.at_ms > LATE_MS
    }

    fn opening(&self, due: &Due) -> String {
        let at = self.at(due.at_ms);
        if self.late(due) {
            return self.say(
                format!("Sorry, this is late. I wanted to remind you {at}, but Lotus was not running."),
                format!("Maaf, ini telat. Harusnya aku ingatkan {at}, tapi saat itu Lotus tidak jalan."),
            );
        }
        let time = self.tz.timestamp_millis_opt(due.at_ms).single().map(|t| t.format("%H:%M").to_string()).unwrap_or_default();
        self.say(format!("It is {time}."), format!("Sudah {time}."))
    }

    fn body(&self, due: &Due, signal: &Signal) -> String {
        let person = &signal.person;
        let about = due.part.follow_up.as_ref().map(|f| f.about.as_str()).filter(|a| !a.is_empty());
        match (&due.said, about) {
            (Some(_), Some(about)) => self.say(format!("You told {person} you would {about}."), format!("Kamu janji ke {person} mau {about}.")),
            (Some(said), None) => {
                let said = cut(said, SAID_CHARS);
                self.say(format!("You told {person}: “{said}”"), format!("Kamu bilang ke {person}: “{said}”"))
            }
            (None, Some(about)) => self.say(
                format!("You asked me to remind you: {person} waits for you to {about}."),
                format!("Kamu minta diingatkan: {person} menunggu kamu {about}."),
            ),
            (None, None) => self.say(format!("You asked me to remind you. {}", due.part.text), format!("Kamu minta diingatkan. {}", due.part.text)),
        }
    }

    fn limit(&self, due_ms: i64) -> String {
        let at = self.at(due_ms);
        if due_ms <= self.now_ms {
            return self.say(format!(" It was due {at}, so that time has passed."), format!(" Batasnya {at}, jadi sudah lewat."));
        }
        self.say(format!(" It is due {at}."), format!(" Batasnya {at}."))
    }

    fn limit_and_left(&self, due_ms: i64) -> String {
        if due_ms <= self.now_ms {
            return self.limit(due_ms);
        }
        let (at, minutes) = (self.at(due_ms), ((due_ms - self.now_ms) as f64 / MINUTE as f64).ceil() as i64);
        let (n, en, id) = match minutes {
            0..=90 => (minutes, "minute", "menit"),
            91..=2879 => ((minutes + 30) / 60, "hour", "jam"),
            _ => ((minutes + 720) / 1440, "day", "hari"),
        };
        let s = if n == 1 { "" } else { "s" };
        self.say(format!(" It is due {at}, so you have {n} {en}{s} left."), format!(" Batasnya {at}, jadi masih ada {n} {id}."))
    }

    fn should_have(&self, due: &Due) -> String {
        let at = self.at(due.at_ms);
        self.say(format!(" I wanted to say this {at}, but Lotus was not running."), format!(" Harusnya aku ingatkan {at}, tapi saat itu Lotus tidak jalan."))
    }

    fn several(&self, n: usize) -> String {
        self.say(format!("You left {n} things with me."), format!("Ada {n} hal yang kamu titip ke aku."))
    }

    fn several_from(&self, people: &[&str]) -> String {
        let people = people.join(", ");
        self.say(format!("You left a few things with me: {people}."), format!("Ada beberapa hal yang kamu titip ke aku: {people}."))
    }

    fn how_did_it_go(&self) -> String {
        self.say("How did it go?", "Hasilnya bagaimana?")
    }

    fn say_sorry(&self, person: &str) -> String {
        self.say(format!("Say sorry to {person}"), format!("Minta maaf dan kabari {person}"))
    }
}
