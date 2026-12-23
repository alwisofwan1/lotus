//! LotusBot reminds the user at the time they promised or picked (ADR-0072).

use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::{Arc, Mutex};

use lotus_automation::lotusbot::{LotusBotPost, LotusBotPoster};
use lotus_automation::watch::desk::Deed;
use lotus_automation::watch::story::{Block, Lang, Story};
use lotus_automation::watch::writer::{Draft, PartDraft, ReplyDraft, ResultDraft, StoryWriter, TaskDraft, WriterInput};
use lotus_automation::watch::{new_watch, Act, Reminders, Signal, StoryDesk, Verdict, WatchAction, WatchConfig, WatchSource, Watcher};
use lotus_automation::{BoxFuture, Clock, Engine, EngineConfig, Registry, ReminderState, Store};
use serde_json::{json, Value};

/// 2026-12-23 14:05 in Asia/Jakarta.
const NOW: i64 = 1_798_009_500_000;
const MINUTE: i64 = 60_000;
const HALF_PAST_TWO: i64 = NOW + 25 * MINUTE;

/// A place where the user wrote at `wrote`, or that does not answer.
#[derive(Default)]
struct Place {
    wrote: Mutex<Option<i64>>,
    down: Mutex<bool>,
}
struct Source(Arc<Place>);
impl WatchSource for Source {
    fn id(&self) -> &'static str {
        "place"
    }
    fn find(&self, _: &Value, _: i64) -> BoxFuture<Result<Vec<Signal>, String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn judge(&self, _: Vec<Signal>, _: i64) -> BoxFuture<Result<Vec<Verdict>, String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn wrote_since(&self, _: &Signal, since_ms: i64) -> BoxFuture<Result<Option<i64>, String>> {
        let answer = if *self.0.down.lock().unwrap() { Err("down".to_string()) } else { Ok(self.0.wrote.lock().unwrap().filter(|at| *at > since_ms)) };
        Box::pin(async move { answer })
    }
    fn act(&self, _: &Signal, _: Act) -> BoxFuture<Result<(), String>> {
        Box::pin(async { Ok(()) })
    }
}

/// Rina wants something by three; Dimas is in no hurry.
struct Writer;
impl StoryWriter for Writer {
    fn write(&self, input: &WriterInput) -> BoxFuture<Result<Draft, String>> {
        let reply = |label: &str, at: Option<&str>| ReplyDraft { label: label.into(), casual: label.into(), at: at.map(Into::into), ..Default::default() };
        let parts = input.signals.iter().enumerate().map(|(i, s)| match s.person.as_str() {
            "Rina" => PartDraft {
                message: i + 1,
                text: "Rina minta kamu cek login fix sebelum jam 3.".into(),
                deadline: Some("2026-12-23T15:00".into()),
                replies: vec![reply("Aku cek sekarang", None), reply("Jam 14:30 ya", Some("2026-12-23T14:30"))],
                about: "cek login fix di staging".into(),
                results: vec![ResultDraft { label: "Sudah, aman".into(), draft: "Aman, Rin.".into() }],
                late: "Maaf Rin, telat.".into(),
                ..Default::default()
            },
            _ => PartDraft {
                message: i + 1,
                text: format!("{} minta pendapatmu.", s.person),
                task: Some(TaskDraft { title: "Baca tombol export".into(), ..Default::default() }),
                ..Default::default()
            },
        });
        let draft = Draft { lang: Lang::Id, parts: parts.collect(), ..Default::default() };
        Box::pin(async move { Ok(draft) })
    }
}

#[derive(Default)]
struct Chat(Mutex<Vec<LotusBotPost>>);
impl LotusBotPoster for Chat {
    fn post(&self, post: LotusBotPost) -> BoxFuture<Result<(), String>> {
        self.0.lock().unwrap().push(post);
        Box::pin(async { Ok(()) })
    }
}

struct At(Arc<AtomicI64>);
impl Clock for At {
    fn now_ms(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

struct World {
    store: Arc<Store>,
    place: Arc<Place>,
    chat: Arc<Chat>,
    engine: Engine,
    watcher: Watcher,
    reminders: Reminders,
    desk: StoryDesk,
    now: Arc<AtomicI64>,
    /// The run that told of Rina's and Dimas's messages.
    run: String,
    _dir: tempfile::TempDir,
}

const RINA: &str = "place:rina";
const DIMAS: &str = "place:dimas";

async fn world() -> World {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(&dir.path().join("automation.db")).unwrap());
    let (place, chat, now): (Arc<Place>, Arc<Chat>, _) = (Arc::default(), Arc::default(), Arc::new(AtomicI64::new(NOW)));
    let watch = store.create_automation(new_watch(&WatchConfig { sources: Default::default(), slip: true }).unwrap(), NOW).unwrap();
    let action = WatchAction::new(Arc::new(Writer), chat.clone(), "Asia/Jakarta").with_clock(Arc::new(At(Arc::clone(&now))));
    let engine = Engine::new(Arc::clone(&store), Registry::new().with_action(action), Arc::new(At(Arc::clone(&now))), EngineConfig::default());
    let signal = |key: &str, person: &str, text: &str| Signal {
        key: key.into(),
        source: "place".into(),
        conversation: key.into(),
        person: person.into(),
        place: "DM".into(),
        text: text.into(),
        link: "https://acme.example/1".into(),
        at_ms: NOW - 5 * MINUTE,
        target: json!({}),
    };
    let signals = [signal(RINA, "Rina", "check the login fix before 3?"), signal(DIMAS, "Dimas", "thoughts on the button?")];
    engine.submit(&watch.id, "first", json!({ "signals": signals })).await.unwrap();
    engine.drain().await;
    let run = chat.0.lock().unwrap()[0].run_id.clone();
    World {
        watcher: Watcher::new(Arc::clone(&store), vec![Arc::new(Source(Arc::clone(&place)))]),
        reminders: Reminders::new(Arc::clone(&store)),
        desk: StoryDesk::new(Arc::clone(&store)),
        store, place, chat, engine, now, run,
        _dir: dir,
    }
}

impl World {
    /// The host's tick at `at`: how many reminders were settled.
    async fn at(&self, at: i64) -> usize {
        self.now.store(at, Ordering::SeqCst);
        let settled = self.reminders.tick(&self.engine, &self.watcher, at).await;
        self.engine.drain().await;
        settled
    }
    /// The user sends an answer to Rina, as the host does it.
    async fn promise(&self, text: &str, at: Option<i64>) {
        let now = self.now.load(Ordering::SeqCst);
        let desk = &self.desk;
        let send = |_| async move {
            desk.answered(&self.run, RINA, at, now)?;
            Ok(json!({ "text": text }))
        };
        desk.once(&self.run, RINA, Deed::Reply, send).await.unwrap();
    }
    fn state(&self, signal: &str) -> Option<ReminderState> {
        self.store.reminders_of(&self.run).unwrap().into_iter().find(|r| r.signal == signal).map(|r| r.state)
    }
    /// The stories told after the first one, with their runs.
    fn reminded(&self) -> Vec<(String, Story)> {
        let posts = self.chat.0.lock().unwrap();
        posts.iter().skip(1).map(|p| (p.run_id.clone(), serde_json::from_value(p.card.clone().unwrap().into_field().1).unwrap())).collect()
    }
}

fn answers(story: &Story, part: usize) -> Vec<String> {
    story.parts[part].blocks.iter().find_map(|b| match b {
        Block::Reply { choices, .. } => Some(choices.iter().map(|c| c.label.clone()).collect()),
        _ => None,
    }).unwrap_or_default()
}

#[tokio::test]
async fn a_promise_is_reminded_of_once_at_its_time() {
    let w = world().await;
    w.promise("Jam 14:30 ya", Some(HALF_PAST_TWO)).await;
    assert_eq!(w.at(HALF_PAST_TWO - 1).await, 0);
    assert_eq!(w.at(HALF_PAST_TWO).await, 1);
    assert_eq!(w.at(HALF_PAST_TWO + MINUTE).await, 0);
    let told = w.reminded();
    assert_eq!(told.len(), 1);
    let story = &told[0].1;
    assert!(story.reminder);
    assert_eq!(story.parts[0].text, "Sudah 14:30. Kamu janji ke Rina mau cek login fix di staging. Batasnya jam 15:00, jadi masih ada 30 menit.");
    assert_eq!(story.lead, "Sudah 14:30. Kamu janji ke Rina mau cek login fix di staging. Batasnya jam 15:00.");
    // The deadline, then how it went: not the answers from before the promise.
    assert!(matches!(&story.parts[0].blocks[..], [Block::Deadline { .. }, Block::Reply { ask: Some(ask), .. }] if ask == "Hasilnya bagaimana?"));
    assert_eq!(answers(story, 0), ["Sudah, aman"]);
    assert_eq!(w.state(RINA), Some(ReminderState::Told));
}

#[tokio::test]
async fn an_answer_for_now_sets_nothing_and_ends_an_earlier_reminder() {
    let w = world().await;
    w.desk.remind(&w.run, RINA, HALF_PAST_TWO, NOW).unwrap();
    w.promise("Aku cek sekarang", None).await;
    assert_eq!(w.state(RINA), None);
    // Two minutes ahead is "now" too, and a time in the past is no promise.
    for at in [NOW + 2 * MINUTE, NOW - MINUTE] {
        w.desk.answered(&w.run, RINA, Some(at), NOW).unwrap();
        assert_eq!(w.state(RINA), None);
    }
}

#[tokio::test]
async fn news_from_the_user_keeps_it_quiet_but_the_promise_itself_is_no_news() {
    let w = world().await;
    w.promise("Jam 14:30 ya", Some(HALF_PAST_TWO)).await;
    *w.place.wrote.lock().unwrap() = Some(NOW + 15 * MINUTE);
    assert_eq!(w.at(HALF_PAST_TWO).await, 1);
    assert!(w.reminded().is_empty());
    let outcome = serde_json::to_value(w.desk.outcomes(&w.run).unwrap()).unwrap();
    assert_eq!(outcome[RINA]["remind"], json!({ "atMs": HALF_PAST_TWO, "state": "answered", "wroteMs": NOW + 15 * MINUTE }));

    let w = world().await;
    w.promise("Jam 14:30 ya", Some(HALF_PAST_TWO)).await;
    *w.place.wrote.lock().unwrap() = Some(NOW + MINUTE);
    w.at(HALF_PAST_TWO).await;
    assert_eq!(w.reminded().len(), 1);
}

#[tokio::test]
async fn a_place_that_does_not_answer_delays_it_shortly_and_never_loses_it() {
    let w = world().await;
    w.desk.remind(&w.run, DIMAS, HALF_PAST_TWO, NOW).unwrap();
    *w.place.down.lock().unwrap() = true;
    assert_eq!(w.at(HALF_PAST_TWO).await, 0);
    assert_eq!(w.at(HALF_PAST_TWO + MINUTE).await, 0);
    assert_eq!(w.at(HALF_PAST_TWO + 2 * MINUTE).await, 1);
    let story = &w.reminded()[0].1;
    assert_eq!(story.parts[0].text, "Sudah 14:30. Kamu minta diingatkan. Dimas minta pendapatmu.");
    // Nothing was answered yet, so the first tools are still there.
    assert!(matches!(&story.parts[0].blocks[..], [Block::Task { .. }]));
}

#[tokio::test]
async fn a_missed_time_is_told_honestly() {
    let w = world().await;
    w.promise("Jam 14:30 ya", Some(HALF_PAST_TWO)).await;
    // Lotus was closed until 16:10; the reminder is in the database.
    let w = World { reminders: Reminders::new(Arc::clone(&w.store)), ..w };
    assert_eq!(w.at(NOW + 125 * MINUTE).await, 1);
    let story = &w.reminded()[0].1;
    assert_eq!(
        story.parts[0].text,
        "Maaf, ini telat. Harusnya aku ingatkan jam 14:30, tapi saat itu Lotus tidak jalan. \
         Kamu janji ke Rina mau cek login fix di staging. Batasnya jam 15:00, jadi sudah lewat."
    );
    assert_eq!(answers(story, 0), ["Minta maaf dan kabari Rina", "Sudah, aman"]);
    assert!(!story.parts[0].blocks.iter().any(|b| matches!(b, Block::Deadline { .. })));
}

#[tokio::test]
async fn reminders_for_one_time_are_one_story() {
    let w = world().await;
    let tomorrow = NOW + 19 * 60 * MINUTE;
    w.desk.remind(&w.run, RINA, tomorrow, NOW).unwrap();
    w.desk.remind(&w.run, DIMAS, tomorrow, NOW).unwrap();
    assert_eq!(w.at(tomorrow).await, 2);
    let told = w.reminded();
    assert_eq!(told.len(), 1);
    let texts: Vec<&str> = told[0].1.parts.iter().map(|p| p.text.as_str()).collect();
    assert_eq!(texts[0], "Ada 2 hal yang kamu titip ke aku.");
    // Same time: in the order of their keys.
    assert_eq!(texts[1], "Kamu minta diingatkan. Dimas minta pendapatmu.");
    assert_eq!(texts[2], "Kamu minta diingatkan: Rina menunggu kamu cek login fix di staging. Batasnya kemarin jam 15:00, jadi sudah lewat.");
    // "14:30" is behind us, so it is no answer any more.
    assert_eq!(answers(&told[0].1, 2), ["Aku cek sekarang"]);
}

#[tokio::test]
async fn a_reminder_can_be_moved_dropped_and_asked_for_again() {
    let w = world().await;
    w.promise("Jam 14:30 ya", Some(HALF_PAST_TWO)).await;
    let later = HALF_PAST_TWO + 10 * MINUTE;
    w.desk.remind(&w.run, RINA, later, NOW).unwrap();
    assert_eq!(w.at(HALF_PAST_TWO).await, 0);
    assert_eq!(w.at(later).await, 1);
    // "Ten more minutes", on the reminder itself: it still knows what was promised.
    let (second, _) = w.reminded().remove(0);
    w.desk.remind(&second, RINA, later + 10 * MINUTE, later).unwrap();
    assert_eq!(w.at(later + 10 * MINUTE).await, 1);
    let (third, story) = w.reminded().remove(1);
    assert!(story.parts[0].text.starts_with("Sudah 14:50. Kamu janji ke Rina mau cek login fix di staging."), "{}", story.parts[0].text);

    w.desk.remind(&third, RINA, later + 30 * MINUTE, later + 10 * MINUTE).unwrap();
    w.desk.forget(&third, RINA).unwrap();
    assert_eq!(w.at(later + 30 * MINUTE).await, 0);
    assert_eq!(w.reminded().len(), 2);
}

#[tokio::test]
async fn a_time_or_message_that_cannot_be_is_refused() {
    let w = world().await;
    assert!(w.desk.remind(&w.run, RINA, NOW, NOW).is_err());
    assert!(w.desk.remind(&w.run, RINA, NOW + 400 * 24 * 60 * MINUTE, NOW).is_err());
    assert!(w.desk.remind(&w.run, "place:nobody", HALF_PAST_TWO, NOW).is_err());
    assert_eq!(w.state(RINA), None);
}
