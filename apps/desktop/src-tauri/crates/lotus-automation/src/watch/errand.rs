//! An errand: one thing LotusBot keeps in mind for the user until a day, or until something
//! happens (ADR-0072). It lives longer than the story or the chat it came from.
//!
//! This file is what an errand is and what the user can do with it: plain rules, no clock, no
//! words. [`errand_clock`](super::errand_clock) finds what is due, and
//! [`errand_words`](super::errand_words) says it.

use std::sync::Arc;

use chrono::{DateTime, Datelike, Days, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Weekday};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::lookout::{News, Wait};
use super::signal::Signal;
use super::story::Lang;
use crate::store::Store;

pub const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
/// The furthest day an errand may have.
const MAX_AHEAD_MS: i64 = 366 * 24 * HOUR;
const TITLE_CHARS: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrandState {
    Open,
    Done,
    Cancelled,
}

/// The day an errand is for. Without a time, `at_ms` is the start of the day.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    pub at_ms: i64,
    pub all_day: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Occasion {
    Day(Day),
    /// Told once when it happens, or when it did not happen in time.
    Event(Wait),
}

/// Why LotusBot speaks up at a time.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NudgeKind {
    DayBefore,
    Morning,
    HalfHour,
    AtTime,
    /// "One more hour", from the user.
    Again,
    /// What was waited for happened.
    Happened,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NudgeState {
    /// Offered, but the user does not want it.
    Off,
    Waiting,
    Told,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Nudge {
    pub kind: NudgeKind,
    pub at_ms: i64,
    pub state: NudgeState,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Errand {
    pub id: String,
    /// What the user does, starting with the verb: "Deploy Orbit".
    pub title: String,
    /// Who asked; empty: the user themselves.
    pub person: String,
    pub lang: Lang,
    /// What `person` writes in, for drafts to them.
    pub person_lang: Lang,
    pub occasion: Occasion,
    /// The user named the moment to be reminded, not the day of something.
    #[serde(default)]
    pub exact: bool,
    /// The earliest first.
    pub nudges: Vec<Nudge>,
    pub state: ErrandState,
    pub created_ms: i64,
    /// The message it came from, so that it can be answered on the day.
    pub signal: Option<Signal>,
    /// The user said that they are prepared.
    #[serde(default)]
    pub ready: bool,
    /// When the user last gave it another day.
    #[serde(default)]
    pub moved_ms: Option<i64>,
    /// Days somebody asked to move it to, which the user turned down.
    #[serde(default)]
    pub kept_from: Vec<i64>,
    /// What happened, once it did.
    #[serde(default)]
    pub news: Option<News>,
}

/// An errand before it is kept.
#[derive(Debug, Clone)]
pub struct NewErrand {
    pub id: String,
    pub title: String,
    pub person: String,
    pub lang: Lang,
    pub person_lang: Lang,
    pub occasion: Occasion,
    pub exact: bool,
    pub signal: Option<Signal>,
}

/// One click on an errand, or LotusBot doing what the user asked in the chat.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum ErrandAct {
    Nudge { kind: NudgeKind, on: bool },
    Move { at_ms: i64, all_day: bool },
    /// "Leave it on its day", when somebody asked to move it.
    Keep { at_ms: i64 },
    Ready {},
    Done {},
    Cancel {},
    /// After a cancel: as it was first planned.
    Restore {},
    Snooze { at_ms: i64 },
}

pub(crate) fn local(ms: i64, tz: Tz) -> Option<DateTime<Tz>> {
    tz.timestamp_millis_opt(ms).single()
}

fn at(date: NaiveDate, hour: u32, minute: u32, tz: Tz) -> Option<i64> {
    let time = date.and_time(NaiveTime::from_hms_opt(hour, minute, 0)?);
    tz.from_local_datetime(&time).earliest().map(|t| t.timestamp_millis())
}

impl Day {
    /// `YYYY-MM-DDTHH:MM`, or `YYYY-MM-DD` for a day without a time, in the user's timezone.
    pub fn parse(text: &str, tz: Tz) -> Option<Self> {
        let text = text.trim();
        if let Ok(date) = NaiveDate::parse_from_str(text, "%Y-%m-%d") {
            return Some(Self { at_ms: at(date, 0, 0, tz)?, all_day: true });
        }
        let time = NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M").ok()?;
        Some(Self { at_ms: tz.from_local_datetime(&time).earliest()?.timestamp_millis(), all_day: false })
    }

    pub fn date(&self, tz: Tz) -> Option<NaiveDate> {
        local(self.at_ms, tz).map(|t| t.date_naive())
    }

    /// As [`parse`](Self::parse) reads it, with the weekday: `Tuesday 2026-12-29T14:00`.
    pub fn text(&self, tz: Tz) -> String {
        let format = if self.all_day { "%A %Y-%m-%d" } else { "%A %Y-%m-%dT%H:%M" };
        local(self.at_ms, tz).map(|t| t.format(format).to_string()).unwrap_or_default()
    }

    /// How many days after the day of `now_ms` it is.
    pub fn days_ahead(&self, now_ms: i64, tz: Tz) -> Option<i64> {
        Some((self.date(tz)? - local(now_ms, tz)?.date_naive()).num_days())
    }

    /// The same time of day on `date`.
    pub(crate) fn on(&self, date: NaiveDate, tz: Tz) -> Option<Self> {
        let time = date.and_time(local(self.at_ms, tz)?.time());
        Some(Self { at_ms: tz.from_local_datetime(&time).earliest()?.timestamp_millis(), ..*self })
    }

    pub fn check(&self, now_ms: i64, tz: Tz) -> Result<(), String> {
        let ahead = self.days_ahead(now_ms, tz).ok_or("that is not a day")?;
        if ahead < 0 || (!self.all_day && self.at_ms <= now_ms) {
            return Err("that time has passed".into());
        }
        if ahead == 0 && self.all_day {
            return Err("for today, name a time".into());
        }
        if self.at_ms - now_ms > MAX_AHEAD_MS {
            return Err("that is more than a year away".into());
        }
        Ok(())
    }
}

/// The last working day before `date`: a Monday is prepared on Friday.
fn working_day_before(date: NaiveDate) -> Option<NaiveDate> {
    let mut day = date.checked_sub_days(Days::new(1))?;
    while matches!(day.weekday(), Weekday::Sat | Weekday::Sun) {
        day = day.checked_sub_days(Days::new(1))?;
    }
    Some(day)
}

/// The times worth a word, without those that passed. On are: the working day before at 16:30 and
/// that morning at 09:00; for something today, or a moment the user named, that time itself.
pub fn plan(day: Day, exact: bool, now_ms: i64, tz: Tz) -> Vec<Nudge> {
    use NudgeKind::*;
    let Some(date) = day.date(tz) else { return vec![] };
    let itself = exact || day.days_ahead(now_ms, tz) == Some(0);
    let mut times: Vec<(NudgeKind, Option<i64>, bool)> = Vec::new();
    if itself {
        times.push((AtTime, Some(day.at_ms), true));
    } else {
        times.push((DayBefore, working_day_before(date).and_then(|d| at(d, 16, 30, tz)), true));
        let nine = at(date, 9, 0, tz);
        // Something at nine or earlier needs its reminder before nine.
        let early = !day.all_day && nine.is_some_and(|nine| day.at_ms <= nine);
        times.push((Morning, if early { Some(day.at_ms - HOUR) } else { nine }, true));
    }
    if !exact && !day.all_day {
        times.push((HalfHour, Some(day.at_ms - 30 * MINUTE), false));
    }
    let mut nudges: Vec<Nudge> = times
        .into_iter()
        .filter_map(|(kind, at_ms, on)| Some(Nudge { kind, at_ms: at_ms.filter(|at| *at > now_ms)?, state: if on { NudgeState::Waiting } else { NudgeState::Off } }))
        .collect();
    nudges.sort_by_key(|n| n.at_ms);
    nudges
}

impl Errand {
    pub fn day(&self) -> Option<Day> {
        match self.occasion {
            Occasion::Day(day) => Some(day),
            Occasion::Event(_) => None,
        }
    }

    /// The newest nudge whose time has come. Older ones would only say the same again.
    pub fn due(&self, now_ms: i64) -> Option<Nudge> {
        self.nudges.iter().filter(|n| n.state == NudgeState::Waiting && n.at_ms <= now_ms).max_by_key(|n| n.at_ms).copied()
    }

    /// Its day is behind us and nothing is left to say.
    pub fn over(&self, now_ms: i64, tz: Tz) -> bool {
        let passed = self.day().and_then(|d| d.days_ahead(now_ms, tz)).is_some_and(|days| days < 0);
        passed && !self.waiting()
    }

    fn waiting(&self) -> bool {
        self.nudges.iter().any(|n| n.state == NudgeState::Waiting)
    }

    /// Everything due by `now_ms` was told.
    pub fn told(&mut self, now_ms: i64) {
        for n in self.nudges.iter_mut().filter(|n| n.state == NudgeState::Waiting && n.at_ms <= now_ms) {
            n.state = NudgeState::Told;
        }
        if self.news.is_some() && !self.waiting() {
            self.state = ErrandState::Done;
        }
    }

    pub fn happened(&mut self, news: News, now_ms: i64) {
        self.news = Some(news);
        self.nudges = vec![Nudge { kind: NudgeKind::Happened, at_ms: now_ms, state: NudgeState::Waiting }];
    }

    fn set(&mut self, day: Day, now_ms: i64, tz: Tz) -> Result<(), String> {
        day.check(now_ms, tz)?;
        self.occasion = Occasion::Day(day);
        self.nudges = plan(day, self.exact && !day.all_day, now_ms, tz);
        self.ready = false;
        Ok(())
    }

    fn act(&mut self, act: ErrandAct, now_ms: i64, tz: Tz) -> Result<(), String> {
        let open = self.state == ErrandState::Open;
        match act {
            ErrandAct::Restore {} if self.state == ErrandState::Cancelled => {
                if let Some(day) = self.day() {
                    self.set(day, now_ms, tz)?;
                }
                self.state = ErrandState::Open;
            }
            ErrandAct::Snooze { at_ms } if open || self.news.is_some() => {
                Day { at_ms, all_day: false }.check(now_ms, tz)?;
                self.nudges.retain(|n| n.kind != NudgeKind::Again);
                self.nudges.push(Nudge { kind: NudgeKind::Again, at_ms, state: NudgeState::Waiting });
                self.nudges.sort_by_key(|n| n.at_ms);
                self.state = ErrandState::Open;
            }
            ErrandAct::Done {} => self.state = ErrandState::Done,
            ErrandAct::Cancel {} => self.state = ErrandState::Cancelled,
            _ if !open => return Err("this one is finished".into()),
            ErrandAct::Nudge { kind, on } => {
                let nudge = self.nudges.iter_mut().find(|n| n.kind == kind && n.at_ms > now_ms).ok_or("that time has passed")?;
                nudge.state = if on { NudgeState::Waiting } else { NudgeState::Off };
            }
            ErrandAct::Move { at_ms, all_day } => {
                self.day().ok_or("this waits for something to happen, not for a day")?;
                self.set(Day { at_ms, all_day }, now_ms, tz)?;
                self.moved_ms = Some(now_ms);
            }
            ErrandAct::Keep { at_ms } => self.kept_from.push(at_ms),
            ErrandAct::Ready {} => self.ready = true,
            ErrandAct::Restore {} | ErrandAct::Snooze { .. } => {}
        }
        Ok(())
    }

    /// For LotusBot's own tools: what it needs to talk about it, with times it can read.
    pub fn summary(&self, tz: Tz) -> Value {
        let reminders: Vec<Value> = self
            .nudges
            .iter()
            .map(|n| json!({ "kind": n.kind, "at": Day { at_ms: n.at_ms, all_day: false }.text(tz), "state": n.state }))
            .collect();
        let (day, waits_for) = match &self.occasion {
            Occasion::Day(day) => (Some(day.text(tz)), None),
            Occasion::Event(wait) => (None, Some(json!({ "what": wait.happening, "ref": wait.target, "name": wait.name }))),
        };
        json!({ "id": self.id, "title": self.title, "person": self.person, "day": day, "waitsFor": waits_for, "reminders": reminders, "state": self.state })
    }

    /// For the UI: everything but where an answer goes.
    pub fn view(&self) -> Value {
        let mut view = json!(self);
        let link = match &self.occasion {
            Occasion::Event(wait) => Some(wait.link.clone()),
            Occasion::Day(_) => self.signal.as_ref().map(|s| s.link.clone()),
        };
        if let Some(fields) = view.as_object_mut() {
            fields.remove("signal");
            fields.insert("link".into(), json!(link));
        }
        view
    }
}

impl NewErrand {
    pub fn plan(self, now_ms: i64, tz: Tz) -> Result<Errand, String> {
        let title = super::cut(self.title.trim().trim_end_matches('.'), TITLE_CHARS);
        if title.is_empty() {
            return Err("give a title".into());
        }
        let nudges = match &self.occasion {
            Occasion::Day(day) => {
                day.check(now_ms, tz)?;
                plan(*day, self.exact && !day.all_day, now_ms, tz)
            }
            Occasion::Event(_) => vec![],
        };
        Ok(Errand {
            id: self.id,
            title,
            person: self.person,
            lang: self.lang,
            person_lang: self.person_lang,
            occasion: self.occasion,
            exact: self.exact,
            nudges,
            state: ErrandState::Open,
            created_ms: now_ms,
            signal: self.signal,
            ready: false,
            moved_ms: None,
            kept_from: vec![],
            news: None,
        })
    }
}

/// The errands the user has with LotusBot: the one way in for the chat, Settings and the tools.
#[derive(Clone)]
pub struct Errands {
    store: Arc<Store>,
    tz: Tz,
}

impl Errands {
    pub fn new(store: Arc<Store>, timezone: &str) -> Self {
        Self { store, tz: timezone.parse().unwrap_or(chrono_tz::UTC) }
    }

    pub fn timezone(&self) -> Tz {
        self.tz
    }

    /// Those still to come, the soonest first, and what waits for an event last.
    pub fn open(&self) -> Result<Vec<Errand>, String> {
        let mut open = self.store.open_errands().map_err(|e| e.to_string())?;
        open.sort_by_key(|e| e.day().map_or(i64::MAX, |d| d.at_ms));
        Ok(open)
    }

    pub fn get(&self, id: &str) -> Result<Option<Errand>, String> {
        self.store.errand(id).map_err(|e| e.to_string())
    }

    /// Keeps it. One with the same id is kept only once.
    pub fn keep(&self, errand: &Errand) -> Result<(), String> {
        self.store.add_errand(errand).map(|_| ()).map_err(|e| e.to_string())
    }

    pub fn act(&self, id: &str, act: ErrandAct, now_ms: i64) -> Result<Errand, String> {
        self.change(id, |e| e.act(act, now_ms, self.tz))
    }

    pub(super) fn change(&self, id: &str, change: impl FnOnce(&mut Errand) -> Result<(), String>) -> Result<Errand, String> {
        self.store.change_errand(id, change).map_err(|e| e.to_string())?.ok_or("LotusBot no longer has this")?
    }
}

/// The errand a story's message became. The same run told twice gives the same id.
pub fn errand_id(run_id: &str, signal_key: &str) -> String {
    format!("{run_id}/{signal_key}")
}
