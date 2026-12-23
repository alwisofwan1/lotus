//! LotusBot's watch end to end, with a fake Slack, model and chat (ADR-0072).

use std::collections::HashMap;
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use lotus_automation::lotusbot::{LotusBotPost, LotusBotPoster};
use lotus_automation::slack::search::{FoundMessage, SlackPerson};
use lotus_automation::slack::watch::{readable, SlackInbox, SlackSource};
use lotus_automation::slack::{SlackApi, SlackMessage};
use lotus_automation::watch::action::signals_of;
use lotus_automation::watch::desk::Deed;
use lotus_automation::watch::story::Emoji;
use lotus_automation::watch::writer::{Draft, NewsDraft, NewsRow, PartDraft, StoryWriter, WriterInput};
use lotus_automation::watch::{new_watch, Act, Signal, StoryDesk, Verdict, WatchAction, WatchConfig, WatchSource, Watcher};
use lotus_automation::{Automation, BoxFuture, Clock, Engine, EngineConfig, NewAutomation, Registry, Spec, Store};
use serde_json::{json, Value};

const ME: &str = "U0EXAMPLE01";
const RINA: &str = "U0EXAMPLE02";
const NOW: i64 = 1_798_009_500_000;
const MINUTE: i64 = 60_000;

/// Search results by query, and everything written.
#[derive(Default)]
struct Slack {
    mentions: Mutex<Vec<FoundMessage>>,
    to_me: Mutex<Vec<FoundMessage>>,
    mine: Mutex<Vec<FoundMessage>>,
    down: Mutex<Option<String>>,
    sent: Mutex<Vec<String>>,
    searches: AtomicUsize,
}

struct Inbox(Arc<Slack>);
impl SlackInbox for Inbox {
    fn session(&self) -> Option<(String, Arc<dyn SlackApi>)> {
        Some((ME.into(), Arc::new(Api(Arc::clone(&self.0)))))
    }
    fn search(&self, query: &str) -> BoxFuture<Result<Vec<FoundMessage>, String>> {
        self.0.searches.fetch_add(1, Ordering::SeqCst);
        let found = match (self.0.down.lock().unwrap().clone(), query) {
            (Some(e), _) => Err(e),
            (_, "to:me") => Ok(self.0.to_me.lock().unwrap().clone()),
            (_, "from:me") => Ok(self.0.mine.lock().unwrap().clone()),
            (_, q) if q == format!("<@{ME}>") => Ok(self.0.mentions.lock().unwrap().clone()),
            (_, q) => panic!("unknown query {q}"),
        };
        Box::pin(async move { found })
    }
    fn people(&self, _: Vec<String>) -> BoxFuture<HashMap<String, SlackPerson>> {
        let people = [(RINA, "Rina", false), ("U0EXAMPLE09", "Buildbot", true), (ME, "Fay", false)];
        let people = people.into_iter().map(|(id, name, bot)| (id.to_string(), SlackPerson { name: name.into(), bot })).collect();
        Box::pin(async move { people })
    }
}

struct Api(Arc<Slack>);
impl Api {
    fn did(&self, what: String) -> BoxFuture<Result<String, String>> {
        self.0.sent.lock().unwrap().push(what);
        Box::pin(async { Ok("1.0".to_string()) })
    }
}
impl SlackApi for Api {
    fn history(&self, _: &str, _: &str) -> BoxFuture<Result<Vec<SlackMessage>, String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn replies(&self, _: &str, _: &str, _: &str) -> BoxFuture<Result<Vec<SlackMessage>, String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn message(&self, _: &str, _: &str) -> BoxFuture<Result<Option<SlackMessage>, String>> {
        Box::pin(async { Ok(None) })
    }
    fn add_reaction(&self, channel: &str, ts: &str, name: &str) -> BoxFuture<Result<(), String>> {
        let did = self.did(format!("react {channel} {ts} {name}"));
        Box::pin(async move { did.await.map(drop) })
    }
    fn remove_reaction(&self, _: &str, _: &str, _: &str) -> BoxFuture<Result<(), String>> {
        Box::pin(async { Ok(()) })
    }
    fn post_reply(&self, channel: &str, thread: &str, text: &str) -> BoxFuture<Result<String, String>> {
        self.did(format!("reply {channel} {thread} {text}"))
    }
    fn post_message(&self, channel: &str, text: &str) -> BoxFuture<Result<String, String>> {
        self.did(format!("post {channel} {text}"))
    }
}

/// Every message needs the user, unless its text says "thanks".
#[derive(Default)]
struct Writer {
    calls: AtomicUsize,
    fail: bool,
}
impl StoryWriter for Writer {
    fn write(&self, input: &WriterInput) -> BoxFuture<Result<Draft, String>> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let mut draft = Draft { news: NewsDraft { text: "News.".into(), rows: vec![] }, ..Default::default() };
        for (i, s) in input.signals.iter().enumerate() {
            if s.text.contains("thanks") {
                draft.news.rows.push(NewsRow { message: i + 1, text: s.text.clone(), emoji: Some(Emoji::Thanks) });
            } else {
                draft.parts.push(PartDraft { message: i + 1, text: format!("{} asks.", s.person), ..Default::default() });
            }
        }
        let result = if self.fail { Err("model down".to_string()) } else { Ok(draft) };
        Box::pin(async move { result })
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
    slack: Arc<Slack>,
    source: Arc<SlackSource>,
    writer: Arc<Writer>,
    chat: Arc<Chat>,
    watcher: Watcher,
    engine: Engine,
    watch: Automation,
    now: Arc<AtomicI64>,
    _dir: tempfile::TempDir,
}

fn world_with(settings: Value, writer: Writer) -> World {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(&dir.path().join("automation.db")).unwrap());
    let (slack, writer, chat): (Arc<Slack>, _, Arc<Chat>) = (Arc::default(), Arc::new(writer), Arc::default());
    let now = Arc::new(AtomicI64::new(NOW));
    let config = WatchConfig { sources: [("slack".to_string(), settings)].into(), slip: true };
    let watch = store.create_automation(new_watch(&config).unwrap(), NOW).unwrap();
    let source = Arc::new(SlackSource::new(Arc::new(Inbox(Arc::clone(&slack))), Arc::clone(&store)));
    let action = WatchAction::new(writer.clone(), chat.clone(), "Asia/Jakarta").with_clock(Arc::new(At(Arc::clone(&now))));
    World {
        watcher: Watcher::new(Arc::clone(&store), vec![source.clone()]),
        engine: Engine::new(Arc::clone(&store), Registry::new().with_action(action), Arc::new(At(Arc::clone(&now))), EngineConfig::default()),
        store, slack, source, writer, chat, watch, now,
        _dir: dir,
    }
}

fn world() -> World {
    world_with(json!({}), Writer::default())
}

impl World {
    /// Moves the clock and lets the watcher look, as the host's tick does.
    async fn after(&self, minutes: i64) -> usize {
        let now = self.now.fetch_add(minutes * MINUTE, Ordering::SeqCst) + minutes * MINUTE;
        let started = self.watcher.tick(&self.engine, now).await;
        self.engine.drain().await;
        started
    }
    fn posts(&self) -> Vec<String> {
        self.chat.0.lock().unwrap().iter().map(|p| p.text.clone()).collect()
    }
}

fn message(channel: &str, user: &str, minutes: i64, text: &str) -> FoundMessage {
    let ts = format!("{}.000100", (NOW + minutes * MINUTE) / 1000);
    FoundMessage {
        channel: channel.into(),
        channel_name: "orbit".into(),
        im: channel.starts_with('D'),
        group: channel.starts_with('G'),
        user: user.into(),
        text: text.into(),
        permalink: format!("https://acme.slack.com/archives/{channel}/{ts}"),
        ts,
        thread_ts: None,
    }
}

#[tokio::test]
async fn a_new_message_is_told_once_and_a_quiet_hour_uses_no_model() {
    let w = world();
    assert_eq!(w.after(1).await, 0);
    w.slack.mentions.lock().unwrap().push(message("C1", RINA, 1, "<@U0EXAMPLE01> can you look?"));
    assert_eq!(w.after(1).await, 1);
    for _ in 0..5 {
        assert_eq!(w.after(1).await, 0);
    }
    assert_eq!(w.writer.calls.load(Ordering::SeqCst), 1);
    let posts = w.posts();
    assert_eq!(posts.len(), 1);
    assert!(posts[0].starts_with("Rina asks.\n\n> @Fay can you look?"), "{}", posts[0]);
    let post = w.chat.0.lock().unwrap()[0].clone();
    let (field, story) = post.card.unwrap().into_field();
    assert_eq!((field, story["needsYou"].as_u64(), story["signals"][0]["place"].as_str()), ("story", Some(1), Some("#orbit")));
}

#[tokio::test]
async fn a_message_from_before_the_watch_is_old_news() {
    let w = world();
    w.slack.mentions.lock().unwrap().push(message("C1", RINA, -60, "<@U0EXAMPLE01> old"));
    assert_eq!(w.after(1).await, 0);
}

#[tokio::test]
async fn a_burst_is_told_as_one_when_it_ends() {
    let w = world();
    w.slack.to_me.lock().unwrap().extend([message("D1", RINA, 1, "hi"), message("D1", RINA, 0, "are you there?")]);
    // The newest is seconds old: Rina may still be typing.
    assert_eq!(w.after(1).await, 0);
    assert_eq!(w.after(1).await, 1);
    let payload = w.store.run_payload(&w.chat.0.lock().unwrap()[0].run_id).unwrap().unwrap();
    let signals = signals_of(&payload);
    assert_eq!(signals.len(), 1);
    assert_eq!(signals[0].text, "are you there?\nhi");
    assert_eq!(w.after(1).await, 0);
}

#[tokio::test]
async fn what_you_answered_or_are_answering_is_not_told() {
    let w = world();
    w.slack.to_me.lock().unwrap().extend([message("D1", RINA, 0, "answered"), message("D2", RINA, 1, "you are in this talk")]);
    w.slack.mine.lock().unwrap().extend([message("D1", ME, 1, "yes"), message("D2", ME, 0, "hello")]);
    assert_eq!(w.after(2).await, 0);
    // Five minutes later the second one still waits for an answer.
    assert_eq!(w.after(4).await, 1);
    assert!(w.posts()[0].contains("you are in this talk") && !w.posts()[0].contains("answered"));
}

#[tokio::test]
async fn bots_group_chatter_and_switched_off_kinds_are_not_told() {
    let w = world_with(json!({ "mentions": false }), Writer::default());
    w.slack.mentions.lock().unwrap().push(message("C1", RINA, 0, "<@U0EXAMPLE01> off"));
    w.slack.to_me.lock().unwrap().extend([message("G1", RINA, 0, "group chatter"), message("D9", "U0EXAMPLE09", 0, "build done")]);
    assert_eq!(w.after(3).await, 0);
}

#[tokio::test]
async fn news_alone_posts_nothing() {
    let w = world();
    w.slack.to_me.lock().unwrap().push(message("D1", RINA, 0, "thanks!"));
    assert_eq!(w.after(2).await, 1);
    assert!(w.posts().is_empty());
}

#[tokio::test]
async fn a_failed_model_still_tells_and_a_failed_slack_loses_nothing() {
    let w = world_with(json!({}), Writer { fail: true, ..Default::default() });
    *w.slack.down.lock().unwrap() = Some("search.messages: missing_scope".into());
    w.slack.to_me.lock().unwrap().push(message("D1", RINA, 0, "can you look?"));
    assert_eq!(w.after(2).await, 0);
    assert!(w.watcher.status(&w.watch.id).problem.unwrap().contains("missing_scope"));
    *w.slack.down.lock().unwrap() = None;
    assert_eq!(w.after(2).await, 1);
    assert_eq!(w.watcher.status(&w.watch.id).problem, None);
    assert!(w.posts()[0].starts_with("Rina: can you look?"));
}

fn review(w: &World) -> Automation {
    w.store
        .create_automation(
            NewAutomation {
                name: "Review".into(),
                trigger: Spec::new("slack", json!({ "channels": ["C1"] })),
                action: Spec::new("pr_review", json!({})),
                outputs: vec![],
            },
            NOW,
        )
        .unwrap()
}

const ASK: &str = "<@U0EXAMPLE01> please review <https://github.com/acme/acme-web/pull/4>";

#[tokio::test]
async fn a_review_request_belongs_to_review_automation_alone() {
    let w = world();
    let review = review(&w);
    let m = message("C1", RINA, 0, ASK);
    w.slack.mentions.lock().unwrap().push(m.clone());
    // Not seen by the review yet: wait for it, do not tell twice.
    assert_eq!(w.after(2).await, 0);
    w.store.mark_seen(&review.id, &format!("C1:{}", m.ts), NOW + 2 * MINUTE).unwrap();
    let lotus_automation::ClaimOutcome::Claimed(run) = w.store.claim_run(&review.id, "acme/acme-web#4@sha", NOW).unwrap() else { panic!() };
    w.store.set_run_payload(&run.id, &json!({ "slack": { "channel": "C1", "thread_ts": m.ts, "message_ts": m.ts } })).unwrap();
    assert_eq!(w.after(1).await, 0);
    assert_eq!(w.after(20).await, 0);
    assert!(w.posts().is_empty());
}

#[tokio::test]
async fn a_request_no_review_takes_is_told() {
    // The review saw it and left it (say, the PR is merged).
    let w = world();
    let seen = review(&w);
    let m = message("C1", RINA, 0, ASK);
    w.slack.mentions.lock().unwrap().push(m.clone());
    w.store.mark_seen(&seen.id, &format!("C1:{}", m.ts), NOW + MINUTE).unwrap();
    assert_eq!(w.after(2).await, 0);
    assert_eq!(w.after(1).await, 1);

    // It never saw it, in a channel it does not watch, or it is off.
    let w = world();
    told_after_two_minutes(&w, message("C2", RINA, 0, ASK)).await;
    let w = world();
    let off = review(&w);
    w.store.set_enabled(&off.id, false).unwrap();
    told_after_two_minutes(&w, message("C1", RINA, 0, ASK)).await;
}

async fn told_after_two_minutes(w: &World, m: FoundMessage) {
    w.slack.mentions.lock().unwrap().push(m);
    assert_eq!(w.after(2).await, 1);
}

#[tokio::test]
async fn a_click_answers_where_the_person_wrote() {
    let w = world();
    let mut threaded = message("C1", RINA, 0, "<@U0EXAMPLE01> three");
    threaded.thread_ts = Some("7.0".into());
    let top = message("C2", RINA, 0, "<@U0EXAMPLE01> two");
    let top_ts = top.ts.clone();
    w.slack.mentions.lock().unwrap().extend([top, threaded]);
    w.slack.to_me.lock().unwrap().push(message("D1", RINA, 0, "one"));
    w.after(2).await;
    let run = w.chat.0.lock().unwrap()[0].run_id.clone();
    let signals = signals_of(&w.store.run_payload(&run).unwrap().unwrap());
    let of = |channel: &str| signals.iter().find(|s| s.key.contains(channel)).unwrap().clone();
    let say = |text: &str| Act::Reply { text: text.into() };
    w.source.act(&of("D1"), say("ok <!channel>")).await.unwrap();
    w.source.act(&of("C2"), say("ok")).await.unwrap();
    w.source.act(&of("C1"), say("ok")).await.unwrap();
    w.source.act(&of("C1"), Act::React { emoji: Emoji::ThumbsUp }).await.unwrap();
    assert!(w.source.act(&of("C1"), say("  ")).await.is_err());
    let sent = w.slack.sent.lock().unwrap().clone();
    assert_eq!(sent[0], "post D1 ok &lt;!channel&gt;");
    assert_eq!(sent[1], format!("reply C2 {top_ts} ok"));
    assert_eq!(sent[2], "reply C1 7.0 ok");
    assert!(sent[3].starts_with("react C1 ") && sent[3].ends_with(" +1"));
}

#[tokio::test]
async fn each_tool_of_a_story_works_once() {
    let w = world();
    w.slack.to_me.lock().unwrap().push(message("D1", RINA, 0, "one"));
    w.after(2).await;
    let run = w.chat.0.lock().unwrap()[0].run_id.clone();
    let key = signals_of(&w.store.run_payload(&run).unwrap().unwrap())[0].key.clone();
    let desk = StoryDesk::new(Arc::clone(&w.store));
    let sends = AtomicUsize::new(0);
    let send = |fail: bool| {
        let sends = &sends;
        move |_: Signal| async move {
            sends.fetch_add(1, Ordering::SeqCst);
            tokio::task::yield_now().await;
            if fail { Err("Slack is down".to_string()) } else { Ok(json!({ "text": "ok" })) }
        }
    };
    // A failure can be tried again.
    assert!(desk.once(&run, &key, Deed::Reply, send(true)).await.is_err());
    // Two quick clicks are one, and so is a click after a restart.
    let (a, b) = tokio::join!(desk.once(&run, &key, Deed::Reply, send(false)), desk.once(&run, &key, Deed::Reply, send(false)));
    assert!(a.is_ok() && b.is_err());
    let again = StoryDesk::new(Arc::clone(&w.store)).once(&run, &key, Deed::Reply, send(false)).await.unwrap();
    assert_eq!(sends.load(Ordering::SeqCst), 2);
    assert_eq!(serde_json::to_value(&again).unwrap(), json!({ key.clone(): { "reply": { "text": "ok" } } }));
    // Another tool of the same message is its own deed; a message of no story has none.
    desk.once(&run, &key, Deed::Task, send(false)).await.unwrap();
    assert_eq!(desk.outcomes(&run).unwrap()[&key].len(), 2);
    assert!(desk.once(&run, "slack:other:1", Deed::Reply, send(false)).await.is_err());
}

/// A second place to watch that is always down.
struct Broken;
impl WatchSource for Broken {
    fn id(&self) -> &'static str {
        "broken"
    }
    fn find(&self, _: &Value, _: i64) -> BoxFuture<Result<Vec<Signal>, String>> {
        Box::pin(async { Err("broken is down".to_string()) })
    }
    fn judge(&self, _: Vec<Signal>, _: i64) -> BoxFuture<Result<Vec<Verdict>, String>> {
        Box::pin(async { Ok(vec![]) })
    }
    fn wrote_since(&self, _: &Signal, _: i64) -> BoxFuture<Result<Option<i64>, String>> {
        Box::pin(async { Ok(None) })
    }
    fn act(&self, _: &Signal, _: Act) -> BoxFuture<Result<(), String>> {
        Box::pin(async { Ok(()) })
    }
}

#[tokio::test]
async fn slack_knows_when_you_wrote_in_the_same_talk() {
    let w = world();
    let asked = message("C1", RINA, 0, "<@U0EXAMPLE01> can you look?");
    w.slack.mentions.lock().unwrap().push(asked.clone());
    w.after(2).await;
    let run = w.chat.0.lock().unwrap()[0].run_id.clone();
    let signal = signals_of(&w.store.run_payload(&run).unwrap().unwrap()).remove(0);
    let in_thread = |minutes| FoundMessage { thread_ts: Some(asked.ts.clone()), ..message("C1", ME, minutes, "done") };
    let elsewhere = message("C1", ME, 20, "another talk in the channel");
    w.slack.mine.lock().unwrap().extend([elsewhere, in_thread(15), in_thread(9), in_thread(1)]);
    assert_eq!(w.source.wrote_since(&signal, NOW + 5 * MINUTE).await, Ok(Some(NOW + 9 * MINUTE)));
    assert_eq!(w.source.wrote_since(&signal, NOW + 16 * MINUTE).await, Ok(None));
    *w.slack.down.lock().unwrap() = Some("down".into());
    assert!(w.source.wrote_since(&signal, NOW).await.is_err());
}

#[tokio::test]
async fn a_source_that_fails_takes_nothing_from_the_others() {
    let mut w = world();
    let config = WatchConfig { sources: [("slack".to_string(), json!({})), ("broken".to_string(), json!({}))].into(), slip: true };
    w.store.replace_definition(&w.watch.id, new_watch(&config).unwrap()).unwrap();
    w.watcher = Watcher::new(Arc::clone(&w.store), vec![w.source.clone(), Arc::new(Broken)]);
    w.slack.to_me.lock().unwrap().push(message("D1", RINA, 0, "one"));
    w.after(2).await;
    assert_eq!(w.posts().len(), 1);
    assert_eq!(w.watcher.status(&w.watch.id).problem.as_deref(), Some("broken is down"));
}

#[test]
fn slack_markup_reads_like_text() {
    let people = [(RINA.to_string(), SlackPerson { name: "Rina".into(), bot: false })].into();
    let raw = "<@U0EXAMPLE02> and <@U0EXAMPLE77|dev> see <https://acme.example/a?b=1&amp;c=2|the doc>, <!subteam^S1|@orbit> <!here> in <#C1|general> a &lt; b <";
    assert_eq!(readable(raw, &people), "@Rina and @dev see the doc, @orbit @here in #general a < b <");
}

#[test]
fn search_results_are_read_with_dms_and_threads() {
    let body = json!({ "ok": true, "messages": { "matches": [
        { "channel": { "id": "D1", "name": RINA }, "type": "im", "user": RINA, "text": "hi", "ts": "2.0", "permalink": "https://acme.slack.com/archives/D1/p2" },
        { "channel": { "id": "C1", "name": "orbit", "is_mpim": false }, "user": RINA, "text": "re", "ts": "3.0", "permalink": "https://acme.slack.com/archives/C1/p3?thread_ts=1.0&cid=C1" },
        { "channel": { "id": "C1", "name": "orbit" }, "user": "U9", "bot_id": "B1", "text": "bot", "ts": "4.0" },
    ] } });
    let found = lotus_automation::slack::search::parse_search(&body.to_string()).unwrap();
    assert_eq!(found.len(), 2);
    assert!(found[0].im && found[0].thread_ts.is_none());
    assert_eq!(found[1].thread_ts.as_deref(), Some("1.0"));
    let refused = r#"{"ok":false,"error":"missing_scope","needed":"search:read"}"#;
    assert!(lotus_automation::slack::search::parse_search(refused).unwrap_err().contains("missing_scope"));
}
