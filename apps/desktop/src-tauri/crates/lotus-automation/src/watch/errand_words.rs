//! An errand in words, on its time (ADR-0072). The words are fixed, so no model is called and
//! none can fail on the day it matters.

use chrono::Datelike;

use super::cut;
use super::errand::{local, Day, Errand, NudgeKind, Occasion, MINUTE};
use super::errand_clock::{DueErrand, Talked};
use super::lookout::{Happening, News, Wait};
use super::reminder::{Words, LATE_MS};
use super::story::{Block, Lang, Part, SignalView, Story, VERSION};

const QUOTE_CHARS: usize = 1_500;
const REPLY_CHARS: usize = 200;

/// The story of what is due: one errand in one paragraph, or several under one opening line.
pub fn compose(due: &[DueErrand], now_ms: i64, tz: chrono_tz::Tz) -> Story {
    let lang = due.first().map(|d| d.errand.lang).unwrap_or_default();
    let words = Words { lang, now_ms, tz };
    let mut parts: Vec<Part> = due
        .iter()
        .map(|d| Part {
            signal: d.errand.signal.as_ref().map(|s| s.key.clone()),
            text: words.errand(d),
            blocks: vec![Block::Errand { errand: d.errand.id.clone(), told: Some(d.nudge.kind) }],
            follow_up: None,
        })
        .collect();
    let lead = match due {
        [one] => words.errand_lead(one),
        _ => {
            let titles: Vec<&str> = due.iter().map(|d| d.errand.title.as_str()).collect();
            words.say(format!("{} things: {}.", due.len(), titles.join(", ")), format!("Ada {} hal: {}.", due.len(), titles.join(", ")))
        }
    };
    if due.len() > 1 {
        let text = words.say(format!("{} things I keep in mind for you.", due.len()), format!("Ada {} hal yang aku jaga untukmu.", due.len()));
        parts.insert(0, Part { signal: None, text, blocks: vec![], follow_up: None });
    }
    let mut signals: Vec<SignalView> = Vec::new();
    for s in due.iter().filter_map(|d| d.errand.signal.as_ref()) {
        if !signals.iter().any(|known| known.key == s.key) {
            signals.push(SignalView { quote: cut(&s.text, QUOTE_CHARS), ..SignalView::from(s) });
        }
    }
    Story { version: VERSION, at: now_ms, lang, lead, needs_you: due.len(), more: 0, reminder: true, signals, parts }
}

/// "Deploy Orbit" inside a sentence; "PR login" keeps its capitals.
fn inside(title: &str) -> String {
    let mut chars = title.chars();
    match (chars.next(), chars.next()) {
        (Some(first), second) if second.is_none_or(|c| !c.is_uppercase()) => first.to_lowercase().chain(title.chars().skip(1)).collect(),
        _ => title.to_string(),
    }
}

const DAYS_ID: [&str; 7] = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

impl Words {
    fn time(&self, ms: i64) -> String {
        local(ms, self.tz).map(|t| t.format("%H:%M").to_string()).unwrap_or_default()
    }

    fn weekday(&self, ms: i64) -> String {
        let Some(t) = local(ms, self.tz) else { return String::new() };
        self.say(t.format("%A").to_string(), DAYS_ID[t.weekday().num_days_from_monday() as usize])
    }

    /// "Today", "Tomorrow", "On Monday": the day itself, to open a sentence.
    fn day(&self, day: Day) -> String {
        match day.days_ahead(self.now_ms, self.tz).unwrap_or_default() {
            0 => self.say("Today", "Hari ini"),
            1 => self.say("Tomorrow", "Besok"),
            -1 => self.say("Yesterday", "Kemarin"),
            2..=6 => self.say(format!("On {}", self.weekday(day.at_ms)), format!("Hari {}", self.weekday(day.at_ms))),
            _ => {
                let date = local(day.at_ms, self.tz).map(|t| t.format("%d/%m").to_string()).unwrap_or_default();
                self.say(format!("On {date}"), format!("Tanggal {date}"))
            }
        }
    }

    /// "Tomorrow at 14:00", or only the day.
    fn day_and_time(&self, day: Day) -> String {
        if day.all_day {
            return self.day(day);
        }
        self.say(format!("{} at {}", self.day(day), self.time(day.at_ms)), format!("{} jam {}", self.day(day), self.time(day.at_ms)))
    }

    fn errand(&self, due: &DueErrand) -> String {
        let e = &due.errand;
        let day = match &e.occasion {
            Occasion::Event(wait) => return self.news(e, wait),
            Occasion::Day(day) => *day,
        };
        let what = inside(&e.title);
        let asked = if e.person.is_empty() { String::new() } else { self.say(format!(" {} asked for it.", e.person), format!(" {} yang minta.", e.person)) };
        if self.now_ms - due.nudge.at_ms > LATE_MS {
            return format!("{}{}", self.late_errand(due, day), self.talked(due));
        }
        match due.nudge.kind {
            NudgeKind::Morning => {
                let time = match (day.all_day, self.lang) {
                    (true, Lang::En) => ", at any time".to_string(),
                    (true, Lang::Id) => ", jamnya bebas".to_string(),
                    (false, Lang::En) => format!(", at {}", self.time(day.at_ms)),
                    (false, Lang::Id) => format!(" jam {}", self.time(day.at_ms)),
                };
                let from = if e.person.is_empty() { String::new() } else { self.asked_on(e) };
                self.say(format!("Today is the day: {what}{time}.{from}"), format!("Hari ini harinya. Kamu {what}{time}{from}.")) + &self.talked(due)
            }
            NudgeKind::HalfHour => {
                let left = ((day.at_ms - self.now_ms) + MINUTE - 1) / MINUTE;
                let time = self.time(day.at_ms);
                self.say(format!("In {left} minutes, at {time}: {what}."), format!("{left} menit lagi, jam {time}, kamu {what}.")) + &asked
            }
            NudgeKind::AtTime => {
                let time = self.time(self.now_ms);
                self.say(format!("It is {time}. Time to {what}."), format!("Sudah {time}. Waktunya {what}.")) + &asked
            }
            NudgeKind::Again => {
                let time = self.time(self.now_ms);
                let when = self.day_and_time(day);
                self.say(format!("It is {time}, so here it is again. {when}: {what}."), format!("Sudah {time}, jadi aku ingatkan lagi. {when} kamu {what}.")) + &asked
            }
            NudgeKind::DayBefore | NudgeKind::Happened => {
                let when = self.day_and_time(day);
                self.say(format!("{when}: {what}."), format!("{when} kamu {what}.")) + &asked
            }
        }
    }

    /// The one line of the corner slip.
    fn errand_lead(&self, due: &DueErrand) -> String {
        match (due.errand.day(), due.nudge.kind) {
            (Some(day), NudgeKind::Morning) if self.now_ms - due.nudge.at_ms <= LATE_MS => {
                let what = inside(&due.errand.title);
                let when = self.day_and_time(day);
                self.say(format!("{when}: {what}."), format!("{when}: {what}."))
            }
            _ => self.errand(due),
        }
    }

    fn asked_on(&self, e: &Errand) -> String {
        let made = Day { at_ms: e.created_ms, all_day: false };
        let day = match made.days_ahead(self.now_ms, self.tz).unwrap_or_default() {
            0 => self.say("today", "hari ini"),
            -1 => self.say("yesterday", "kemarin"),
            -6..=-2 => self.say(format!("last {}", self.weekday(e.created_ms)), format!("hari {} lalu", self.weekday(e.created_ms))),
            _ => {
                let date = local(e.created_ms, self.tz).map(|t| t.format("%d/%m").to_string()).unwrap_or_default();
                self.say(format!("on {date}"), format!("tanggal {date}"))
            }
        };
        self.say(format!(" {} asked for it {day}.", e.person), format!(", permintaan {} {day}", e.person))
    }

    fn talked(&self, due: &DueErrand) -> String {
        let person = &due.errand.person;
        match due.talked {
            Some(Talked::Today) => self.say(format!(" You already wrote to {person} today."), format!(" Kamu sudah mengobrol dengan {person} hari ini.")),
            Some(Talked::Yesterday) => self.say(format!(" You last wrote to {person} yesterday."), format!(" Kamu terakhir mengobrol dengan {person} kemarin.")),
            None => String::new(),
        }
    }

    fn late_errand(&self, due: &DueErrand, day: Day) -> String {
        let (title, at) = (&due.errand.title, self.at(due.nudge.at_ms));
        let sorry = self.say(
            format!("Sorry, this is late. I wanted to remind you {at}, but Lotus was closed."),
            format!("Maaf, ini telat. Harusnya aku ingatkan {at}, tapi Lotus sedang tertutup."),
        );
        let ahead = day.days_ahead(self.now_ms, self.tz).unwrap_or_default();
        let passed = ahead < 0 || (!day.all_day && day.at_ms <= self.now_ms);
        let when = if day.all_day { self.day(day).to_lowercase() } else { self.at(day.at_ms) };
        let state = if passed {
            self.say(format!("{title} was {when}, so that time has passed."), format!("{title} waktunya {when}, jadi sudah lewat."))
        } else if ahead == 0 && !day.all_day {
            self.say(format!("{title} is still {when}."), format!("{title} masih {when} nanti."))
        } else {
            self.say(format!("{title} is {when}."), format!("{title} waktunya {when}."))
        };
        format!("{sorry} {state}")
    }

    fn news(&self, e: &Errand, wait: &Wait) -> String {
        let title = &e.title;
        match &e.news {
            Some(News::Merged { by, checks }) => {
                let by = if by.is_empty() { String::new() } else { self.say(format!(" by {by}"), format!(" oleh {by}")) };
                let checks = match checks {
                    Some(true) => self.say(" All checks are green.", " Semua cek hijau."),
                    Some(false) => self.say(" But a check failed.", " Tapi ada cek yang gagal."),
                    None => String::new(),
                };
                self.say(format!("{title} is merged{by}.{checks}"), format!("{title} sudah di-merge{by}.{checks}"))
            }
            Some(News::Closed) => self.say(
                format!("{title} was closed without a merge. I stopped waiting for it."),
                format!("{title} ditutup tanpa di-merge. Aku berhenti menjaganya."),
            ),
            Some(News::Checks { failed }) if failed.is_empty() => self.say(format!("The checks of {title} are done. All green."), format!("Cek {title} sudah selesai. Semua hijau.")),
            Some(News::Checks { failed }) => {
                let names = cut(&failed.join(", "), REPLY_CHARS);
                self.say(format!("The checks of {title} are done. Failed: {names}."), format!("Cek {title} sudah selesai. Yang gagal: {names}."))
            }
            Some(News::Reply { person, text }) => {
                let text = cut(text, REPLY_CHARS);
                self.say(format!("{person} wrote on {title}: “{text}”"), format!("{person} menulis di {title}: “{text}”"))
            }
            Some(News::Expired) | None => {
                let (en, id) = match wait.happening {
                    Happening::Merged => ("is not merged yet", "belum di-merge"),
                    Happening::Checks => ("has no finished checks yet", "ceknya belum selesai"),
                    Happening::Reply => ("has no new reply yet", "belum ada balasan"),
                };
                self.say(
                    format!("As far as I can see, {title} {en}. I waited long enough, so I stop here."),
                    format!("Sejauh yang aku lihat, {title} {id}. Aku sudah cukup lama menunggu, jadi aku berhenti di sini."),
                )
            }
        }
    }
}
