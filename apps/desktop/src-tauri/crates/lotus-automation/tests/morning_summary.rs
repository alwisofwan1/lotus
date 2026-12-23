//! The morning summary (#388): fixed rules gather, a brief is posted only when something is new,
//! and the model is called only then.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use lotus_automation::agent_prompt::{LotusBotPost, LotusBotPoster};
use lotus_automation::morning_summary::{
    new_morning_summary, BriefItem, BriefSources, BriefWriter, Gathered, MorningConfig, MorningSummaryAction, Opens, Section, Written,
};
use lotus_automation::{ActionContext, ActionKind, ActionResult, BoxFuture, ClaimOutcome, Clock, NewDraft, Store};
use serde_json::Value;

const NOW: i64 = 1_796_800_000_000;
const HOUR: i64 = 3_600_000;

struct FixedClock;
impl Clock for FixedClock {
    fn now_ms(&self) -> i64 {
        NOW
    }
}

struct MovingClock(Arc<std::sync::atomic::AtomicI64>);
impl Clock for MovingClock {
    fn now_ms(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

struct Sources(Mutex<Gathered>);
impl BriefSources for Sources {
    fn gather(&self, _: &MorningConfig) -> BoxFuture<Gathered> {
        let g = self.0.lock().unwrap().clone();
        Box::pin(async move { g })
    }
}

#[derive(Default)]
struct Writer {
    calls: AtomicUsize,
    fail: bool,
    pick: Option<String>,
}
impl BriefWriter for Writer {
    fn write(&self, items: &[BriefItem], new: &[String], _: i64) -> BoxFuture<Result<Written, String>> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let reply = if self.fail {
            Err("model down".to_string())
        } else {
            Ok(Written {
                lead: format!("{} items, {} new.", items.len(), new.len()),
                start_key: self.pick.clone(),
                start_why: "Oldest, and it blocks dev-two.".into(),
            })
        };
        Box::pin(async move { reply })
    }
}

#[derive(Default)]
struct Bot(Mutex<Vec<LotusBotPost>>);
impl LotusBotPoster for Bot {
    fn post(&self, post: LotusBotPost) -> BoxFuture<Result<(), String>> {
        self.0.lock().unwrap().push(post);
        Box::pin(async { Ok(()) })
    }
}

fn item(key: &str, section: Section, hours_ago: i64) -> BriefItem {
    BriefItem {
        key: key.into(),
        section,
        label: key.trim_start_matches("pr:").into(),
        title: format!("Title of {key}"),
        detail: "by dev-two".into(),
        since_ms: Some(NOW - hours_ago * HOUR),
        open: Opens { kind: "url".into(), target: format!("https://github.com/{key}"), workspace: None },
    }
}

struct Setup {
    store: Arc<Store>,
    automation: lotus_automation::Automation,
    writer: Arc<Writer>,
    bot: Arc<Bot>,
    sources: Arc<Sources>,
    _dir: tempfile::TempDir,
}

fn setup(writer: Writer, items: Vec<BriefItem>) -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(Store::open(&dir.path().join("a.db")).unwrap());
    let new = new_morning_summary(&["mon", "tue", "wed", "thu", "fri"], "08:00", "Asia/Jakarta", &MorningConfig::default()).unwrap();
    let automation = store.create_automation(new, 1).unwrap();
    Setup {
        store,
        automation,
        writer: Arc::new(writer),
        bot: Arc::default(),
        sources: Arc::new(Sources(Mutex::new(Gathered { items, failed: vec![], notes: vec![] }))),
        _dir: dir,
    }
}

impl Setup {
    fn action(&self) -> MorningSummaryAction {
        MorningSummaryAction::new(self.sources.clone(), self.writer.clone(), Arc::clone(&self.store))
            .with_lotusbot(self.bot.clone())
            .with_clock(Arc::new(FixedClock))
    }

    /// One run, with its result stored the way the engine stores it.
    async fn run(&self, key: &str) -> ActionResult {
        self.run_with(key, Arc::new(FixedClock)).await
    }

    async fn run_with(&self, key: &str, clock: Arc<dyn Clock>) -> ActionResult {
        let ClaimOutcome::Claimed(run) = self.store.claim_run(&self.automation.id, key, 1).unwrap() else { panic!("not claimed") };
        let ctx = ActionContext { automation: self.automation.clone(), run_id: run.id.clone(), payload: Value::Null };
        let result = self.action().with_clock(clock).execute(ctx).await;
        if let ActionResult::Drafted { subject, content, .. } = &result {
            let draft = NewDraft { run_id: run.id, automation_id: self.automation.id.clone(), kind: "morning_summary".into(), subject: subject.clone(), content: content.clone() };
            self.store.save_draft(draft, NOW).unwrap();
        }
        result
    }

    fn set_items(&self, items: Vec<BriefItem>) {
        self.sources.0.lock().unwrap().items = items;
    }
}

#[tokio::test]
async fn new_items_post_one_brief_and_a_quiet_morning_calls_no_model() {
    let s = setup(Writer { pick: Some("pr:acme/web#4".into()), ..Default::default() }, vec![
        item("task:7", Section::InReview, 30),
        item("pr:acme/web#4", Section::Review, 48),
        item("chat:t1", Section::Waiting, 1),
        item("pr:orbit/app#9", Section::Review, 3),
    ]);

    let first = s.run("schedule@1").await;
    assert!(matches!(first, ActionResult::Drafted { delivered: true, .. }), "{first:?}");
    assert_eq!(s.writer.calls.load(Ordering::SeqCst), 1);
    let posts = s.bot.0.lock().unwrap().clone();
    assert_eq!(posts.len(), 1);
    let brief = posts[0].card.clone().unwrap().into_field().1;
    // PRs first (oldest first), then chats, then tasks.
    let keys: Vec<&str> = brief["items"].as_array().unwrap().iter().map(|i| i["key"].as_str().unwrap()).collect();
    assert_eq!(keys, ["pr:acme/web#4", "pr:orbit/app#9", "chat:t1", "task:7"]);
    assert_eq!(brief["start"]["key"], "pr:acme/web#4");
    assert_eq!(brief["newCount"], 4);
    assert!(posts[0].text.contains("**PRs waiting for your review**") && posts[0].text.contains("(new)"), "{}", posts[0].text);

    // Nothing new: no model call, no post.
    let quiet = s.run("schedule@2").await;
    assert!(matches!(quiet, ActionResult::NothingToReport { .. }), "{quiet:?}");
    assert_eq!(s.writer.calls.load(Ordering::SeqCst), 1);
    assert_eq!(s.bot.0.lock().unwrap().len(), 1);

    // One new item: a brief again, the old ones listed but not marked new.
    s.set_items(vec![item("pr:acme/web#4", Section::Review, 72), item("pr:acme/web#5", Section::Review, 2)]);
    let again = s.run("schedule@3").await;
    assert!(matches!(again, ActionResult::Drafted { .. }), "{again:?}");
    let brief = s.bot.0.lock().unwrap()[1].card.clone().unwrap().into_field().1;
    let items = brief["items"].as_array().unwrap();
    assert_eq!(items[0]["key"], "pr:acme/web#5", "new before seen");
    assert_eq!(items[0]["new"], true);
    assert_eq!(items[1]["new"], false);
    assert_eq!(brief["newCount"], 1);
}

#[tokio::test]
async fn an_item_still_waiting_after_two_days_comes_up_again_at_most_every_two_days() {
    let s = setup(Writer::default(), vec![item("pr:acme/web#4", Section::Review, 72), item("pr:acme/web#5", Section::Review, 1)]);
    let at = Arc::new(std::sync::atomic::AtomicI64::new(NOW));
    let clock = Arc::new(MovingClock(Arc::clone(&at)));
    let run = |key: &'static str| {
        let s = &s;
        let clock = Arc::clone(&clock);
        async move { s.run_with(key, clock).await }
    };
    assert!(matches!(run("schedule@1").await, ActionResult::Drafted { .. }));

    // A day later: nothing new, and nothing brought up in the last two days.
    at.store(NOW + 24 * HOUR, Ordering::SeqCst);
    assert!(matches!(run("schedule@2").await, ActionResult::NothingToReport { .. }));

    // Two days after the first brief: #4 (waiting 5 days) comes up again; #5 (2 days) too.
    at.store(NOW + 49 * HOUR, Ordering::SeqCst);
    let again = run("schedule@3").await;
    assert!(matches!(&again, ActionResult::Drafted { detail, .. } if detail == "0 new, 2 still waiting; posted to LotusBot"), "{again:?}");
    let brief = s.bot.0.lock().unwrap()[1].card.clone().unwrap().into_field().1;
    assert_eq!(brief["items"][0]["again"], true);
    assert_eq!(brief["items"][0]["new"], false);
    assert_eq!(brief["againCount"], 2);
    assert!(s.bot.0.lock().unwrap()[1].text.contains("(still waiting)"));

    // The next morning: they were just brought up, so quiet again.
    at.store(NOW + 73 * HOUR, Ordering::SeqCst);
    assert!(matches!(run("schedule@4").await, ActionResult::NothingToReport { .. }));
}

#[tokio::test]
async fn a_task_long_in_review_is_never_brought_up_again() {
    let s = setup(Writer::default(), vec![item("task:k1", Section::InReview, 120)]);
    let at = Arc::new(std::sync::atomic::AtomicI64::new(NOW));
    let clock: Arc<dyn Clock> = Arc::new(MovingClock(Arc::clone(&at)));
    assert!(matches!(s.run_with("schedule@1", Arc::clone(&clock)).await, ActionResult::Drafted { .. }));
    at.store(NOW + 72 * HOUR, Ordering::SeqCst);
    assert!(matches!(s.run_with("schedule@2", clock).await, ActionResult::NothingToReport { .. }));
}

#[tokio::test]
async fn a_failed_model_still_posts_with_a_plain_lead_and_its_own_pick() {
    let s = setup(Writer { fail: true, ..Default::default() }, vec![item("pr:acme/web#4", Section::Review, 5)]);
    let result = s.run("schedule@1").await;
    assert!(matches!(&result, ActionResult::Drafted { detail, .. } if detail.contains("(plain opening: ")), "{result:?}");
    let brief = s.bot.0.lock().unwrap()[0].card.clone().unwrap().into_field().1;
    // The first brief has no last brief to compare with.
    assert_eq!(brief["lead"], "One thing waits for you.");
    assert_eq!(brief["start"]["key"], "pr:acme/web#4");
}

#[tokio::test]
async fn a_pick_that_is_not_in_the_list_is_replaced() {
    let s = setup(Writer { pick: Some("pr:made/up#1".into()), ..Default::default() }, vec![item("pr:acme/web#4", Section::Review, 5)]);
    s.run("schedule@1").await;
    let brief = s.bot.0.lock().unwrap()[0].card.clone().unwrap().into_field().1;
    assert_eq!(brief["start"]["key"], "pr:acme/web#4");
}

#[tokio::test]
async fn nothing_waiting_posts_nothing_and_an_unreadable_list_is_named() {
    let s = setup(Writer::default(), vec![]);
    assert!(matches!(s.run("schedule@1").await, ActionResult::NothingToReport { .. }));
    assert_eq!(s.writer.calls.load(Ordering::SeqCst), 0);

    s.sources.0.lock().unwrap().failed = vec!["PRs: gh is not signed in".into()];
    assert!(matches!(s.run("schedule@2").await, ActionResult::Failed { .. }), "every list failed");

    s.set_items(vec![item("chat:t1", Section::Waiting, 1)]);
    s.run("schedule@3").await;
    let post = s.bot.0.lock().unwrap()[0].clone();
    assert!(post.text.contains("Not read: PRs: gh is not signed in"), "{}", post.text);
}

#[test]
fn settings_default_to_every_list_and_refuse_unknown_fields() {
    let config: MorningConfig = serde_json::from_value(serde_json::json!({})).unwrap();
    assert_eq!(config, MorningConfig::default());
    assert!(serde_json::from_value::<MorningConfig>(serde_json::json!({ "slack": true })).is_err());
    let new = new_morning_summary(&["mon", "fri"], "07:30", "UTC", &MorningConfig { chats: false, ..Default::default() }).unwrap();
    assert_eq!(new.trigger.config["cron"], "30 7 * * 1,5");
    assert_eq!(new.action.kind, "morning_summary");
    let weekdays = vec!["mon", "tue", "wed", "thu", "fri"].into_iter().map(String::from).collect::<Vec<_>>();
    assert_eq!(lotus_automation::morning_summary::simple_schedule("0 8 * * 1-5"), Some((weekdays, "08:00".into())));
    assert_eq!(lotus_automation::morning_summary::simple_schedule("30 7 * * 1,5").unwrap().0, ["mon", "fri"]);
    assert_eq!(lotus_automation::morning_summary::simple_schedule("0 8 * * *").unwrap().0.len(), 7);
    assert_eq!(lotus_automation::morning_summary::simple_schedule("0 8 1 * *"), None);
}

#[test]
fn the_writer_reads_the_users_notes_as_their_words_never_as_new_items() {
    use lotus_automation::morning_summary::{writer_prompt, writer_prompt_with};
    let item = BriefItem {
        key: "pr:acme/acme-web#4".into(),
        section: Section::Review,
        label: "acme/acme-web#4".into(),
        title: "Fix login".into(),
        detail: "by dev-two".into(),
        since_ms: None,
        open: Opens { kind: "url".into(), target: "https://example.com".into(), workspace: None },
    };
    let plain = writer_prompt(std::slice::from_ref(&item), &[], 0);
    assert!(!plain.contains("told earlier briefs"));
    let with = writer_prompt_with(&[item], &[], 0, &["Focus on: agents waiting for me".into()]);
    assert!(with.contains("never name an item that is not in the list above"));
    assert!(with.ends_with("- Focus on: agents waiting for me"));
}
