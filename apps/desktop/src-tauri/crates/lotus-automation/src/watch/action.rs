//! One run: the signals the watcher found, told by the writer, or a due reminder in fixed words;
//! posted into LotusBot's chat.

use std::sync::Arc;

use serde_json::{json, Value};

use super::reminder::{self, Due};
use super::signal::Signal;
use super::story::Story;
use super::writer::{compile, StoryWriter, WriterInput};
use super::{cut, KIND};
use crate::lotusbot::{LotusBotCard, LotusBotPost, LotusBotPoster};
use crate::ports::{Clock, SystemClock};
use crate::registry::{ActionContext, ActionKind, ActionResult, BoxFuture};

/// The most conversations one story tells; the rest are counted.
pub const MAX_TOLD: usize = 10;

pub struct WatchAction {
    writer: Arc<dyn StoryWriter>,
    poster: Arc<dyn LotusBotPoster>,
    /// Who LotusBot is and how the user likes to be talked to, read anew for each story.
    voice: Arc<dyn Fn() -> String + Send + Sync>,
    timezone: chrono_tz::Tz,
    clock: Arc<dyn Clock>,
}

impl WatchAction {
    pub fn new(writer: Arc<dyn StoryWriter>, poster: Arc<dyn LotusBotPoster>, timezone: &str) -> Self {
        Self {
            writer,
            poster,
            voice: Arc::new(String::new),
            timezone: timezone.parse().unwrap_or(chrono_tz::UTC),
            clock: Arc::new(SystemClock),
        }
    }

    pub fn with_voice(mut self, voice: Arc<dyn Fn() -> String + Send + Sync>) -> Self {
        self.voice = voice;
        self
    }

    pub fn with_clock(mut self, clock: Arc<dyn Clock>) -> Self {
        self.clock = clock;
        self
    }
}

/// The signals a run was handed (its stored payload), for the action and for the user's clicks later.
pub fn signals_of(payload: &Value) -> Vec<Signal> {
    serde_json::from_value(payload["signals"].clone()).unwrap_or_default()
}

impl ActionKind for WatchAction {
    fn kind(&self) -> &str {
        KIND
    }

    fn execute(&self, ctx: ActionContext) -> BoxFuture<ActionResult> {
        let poster = Arc::clone(&self.poster);
        let reminders = Due::of(&ctx.payload);
        let mut signals = signals_of(&ctx.payload);
        if !reminders.is_empty() {
            let story = reminder::compose(&reminders, &signals, self.clock.now_ms(), self.timezone);
            return Box::pin(async move {
                let told = format!("reminded of {}; posted to LotusBot", story.needs_you);
                post(poster.as_ref(), &ctx, story, told).await
            });
        }
        let more = signals.len().saturating_sub(MAX_TOLD);
        // Oldest first, so the ones dropped to a count are the oldest.
        signals.drain(..more);
        let input = WriterInput { signals, more, now_ms: self.clock.now_ms(), timezone: self.timezone, voice: (self.voice)() };
        let writer = Arc::clone(&self.writer);
        Box::pin(async move {
            if input.signals.is_empty() {
                return ActionResult::NothingToReport { reason: "no messages".into() };
            }
            // A failed model call still tells: the messages themselves, without tools.
            let (draft, problem) = match writer.write(&input).await {
                Ok(draft) => (draft, None),
                Err(e) => (Default::default(), Some(e)),
            };
            let story = compile(draft, &input);
            if story.needs_you == 0 {
                return ActionResult::NothingToReport { reason: format!("{} new, none needs you", input.signals.len()) };
            }
            let told = format!("{} need you; posted to LotusBot", story.needs_you);
            let told = match problem {
                Some(e) => format!("{told} (plain words: {})", cut(&e, 200)),
                None => told,
            };
            post(poster.as_ref(), &ctx, story, told).await
        })
    }
}

/// Posts `story` into LotusBot's chat and keeps it as the run's result.
async fn post(poster: &dyn LotusBotPoster, ctx: &ActionContext, story: Story, told: String) -> ActionResult {
    let text = story.text();
    let story = match serde_json::to_value(&story) {
        Ok(value) => value,
        Err(e) => return ActionResult::FailedFinal { error: format!("story: {e}") },
    };
    let post = LotusBotPost {
        automation_id: ctx.automation.id.clone(),
        automation_name: ctx.automation.name.clone(),
        run_id: ctx.run_id.clone(),
        text: text.clone(),
        card: Some(LotusBotCard::Story(story.clone())),
    };
    if let Err(e) = poster.post(post).await {
        return ActionResult::Failed { error: format!("story ready, LotusBot not reached: {e}") };
    }
    ActionResult::Drafted { subject: ctx.automation.name.clone(), content: json!({ "text": text, "story": story }), detail: told, delivered: true }
}
