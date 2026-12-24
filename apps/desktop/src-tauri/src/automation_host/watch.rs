//! LotusBot's watch on this machine (ADR-0072): Settings, the newest story for the corner slip,
//! and the user's clicks on a story. The rules live in `lotus_automation::watch`.
//!
//! To watch a new place, add its source in [`WatchHost::new`] and its settings in the UI.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use lotus_automation::slack::search::{FoundMessage, SlackPerson};
use lotus_automation::slack::watch::{SlackInbox, SlackSource};
use lotus_automation::slack::SlackApi;
use lotus_automation::watch::desk::{Deed, Outcomes};
use lotus_automation::watch::story::Emoji;
use lotus_automation::watch::writer::AgentStoryWriter;
use lotus_automation::github::GhCli;
use lotus_automation::watch::errand::errand_id;
use lotus_automation::watch::{new_watch, Act, ErrandAct, ErrandClock, Errands, Reminders, StoryDesk, WatchAction, WatchConfig, WatchSource, Watcher, KIND};
use lotus_automation::{BoxFuture, Clock, Engine, Store, SystemClock};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use super::errand_github::GitHubLookout;
use super::lotusbot::{ChatLotusBot, LastRunView};
use super::{cheap_runner, runtime, system_timezone, AutomationRuntime};
use crate::automation_slack::SlackAsUser;
use crate::bridge_tasks::{create_task, CreateBridgeTaskInput, TaskSource};
use crate::AppError;

pub struct WatchHost {
    watcher: Watcher,
    desk: StoryDesk,
    reminders: Reminders,
    errand_clock: ErrandClock,
    pub(super) errands: Errands,
    pub(super) github: Arc<GitHubLookout>,
}

impl WatchHost {
    pub fn new(store: &Arc<Store>, slack: SlackAsUser, gh: &Arc<GhCli>) -> Self {
        let inbox = HostSlackInbox { slack: Arc::new(slack), people: Arc::default() };
        let sources: Vec<Arc<dyn WatchSource>> = vec![Arc::new(SlackSource::new(Arc::new(inbox), Arc::clone(store)))];
        let errands = Errands::new(Arc::clone(store), &system_timezone());
        let github = Arc::new(GitHubLookout::new(Arc::clone(gh)));
        // As Settings first offers it, so that a watch made for an errand reads well when turned on.
        let fallback = WatchConfig { sources: [("slack".to_string(), json!({ "mentions": true, "dms": true }))].into(), slip: true };
        Self {
            watcher: Watcher::new(Arc::clone(store), sources),
            desk: StoryDesk::new(Arc::clone(store)),
            reminders: Reminders::new(Arc::clone(store)),
            errand_clock: ErrandClock::new(Arc::clone(store), errands.clone(), vec![github.clone()], fallback),
            errands,
            github,
        }
    }

    pub async fn tick(&self, engine: &Engine, now_ms: i64) -> usize {
        self.watcher.tick(engine, now_ms).await + self.reminders.tick(engine, &self.watcher, now_ms).await + self.errand_clock.tick(engine, &self.watcher, now_ms).await
    }
}

/// The run behind each story: the cheap model writes, LotusBot's chat shows.
pub fn action(app: &AppHandle, store: &Arc<Store>) -> WatchAction {
    WatchAction::new(
        Arc::new(AgentStoryWriter::new(Arc::new(cheap_runner()), "claude")),
        Arc::new(ChatLotusBot(app.clone())),
        &system_timezone(),
    )
    .with_voice(Arc::new(voice))
    .with_errands(Errands::new(Arc::clone(store), &system_timezone()))
}

/// LotusBot's Soul and the user's Profile, so a story sounds like the LotusBot they know.
fn voice() -> String {
    let soul = crate::chat_runtime::soul::read(&crate::chat_runtime::lotusbot_folder());
    let profile = crate::chat_runtime::memory::lotusbot_profile();
    let about = profile["text"].as_str().unwrap_or_default();
    [format!("Your name is {}.", soul.name), soul.body, about.to_string()].map(|t| t.trim().to_string()).join("\n\n").trim().to_string()
}

/// The running Slack session, and the names it has looked up so far.
struct HostSlackInbox {
    slack: Arc<SlackAsUser>,
    people: Arc<Mutex<HashMap<String, SlackPerson>>>,
}

impl SlackInbox for HostSlackInbox {
    fn session(&self) -> Option<(String, Arc<dyn SlackApi>)> {
        self.slack.get().map(|(web, me)| (me, Arc::new(web) as Arc<dyn SlackApi>))
    }

    fn search(&self, query: &str) -> BoxFuture<Result<Vec<FoundMessage>, String>> {
        let (session, query) = (self.slack.get(), query.to_string());
        Box::pin(async move { session.ok_or("Slack is not connected")?.0.search(&query).await })
    }

    fn people(&self, ids: Vec<String>) -> BoxFuture<HashMap<String, SlackPerson>> {
        let (session, cache) = (self.slack.get(), Arc::clone(&self.people));
        Box::pin(async move {
            let known = |id: &String| cache.lock().unwrap_or_else(|p| p.into_inner()).get(id).cloned();
            let mut found = HashMap::new();
            for id in ids {
                let person = match (known(&id), &session) {
                    (Some(person), _) => Some(person),
                    // One name that cannot be read is no reason to say nothing.
                    (None, Some((web, _))) => web.person(&id).await.unwrap_or_default(),
                    (None, None) => None,
                };
                if let Some(person) = person {
                    cache.lock().unwrap_or_else(|p| p.into_inner()).insert(id.clone(), person.clone());
                    found.insert(id, person);
                }
            }
            found
        })
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchView {
    pub id: String,
    pub enabled: bool,
    pub config: WatchConfig,
    /// The last check that worked, and why the newest one did not.
    pub checked_ms: Option<i64>,
    pub problem: Option<String>,
    pub last_run: Option<LastRunView>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WatchForm {
    pub enabled: bool,
    pub config: WatchConfig,
}

/// The newest story, for the slip in the corner. Which ones the user has seen is the UI's to keep.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestStory {
    pub run_id: String,
    pub story: Value,
}

/// One click on a story. It names a message, never a channel: where it goes is looked up here.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum StoryAct {
    /// `remind_at`: the later time this answer promises, if any.
    Reply {
        text: String,
        #[serde(rename = "remindAt", default)]
        remind_at: Option<i64>,
        /// The answer says no, so what the message asked for is not kept.
        #[serde(default)]
        declines: bool,
    },
    React { emoji: Emoji },
    Task {
        title: String,
        #[serde(rename = "workspaceId")]
        workspace_id: String,
    },
    Skip {},
    /// Tell it again then; also changes a time set before.
    Remind {
        #[serde(rename = "atMs")]
        at_ms: i64,
    },
    /// No reminder after all.
    Forget {},
}

/// A local project a task can go to.
#[derive(Debug, Serialize)]
pub struct StoryProject {
    pub id: String,
    pub name: String,
}

impl AutomationRuntime {
    pub fn lotusbot_watch(&self) -> Result<Option<WatchView>, String> {
        let Some(a) = self.the_one(KIND)? else { return Ok(None) };
        let status = self.watch.watcher.status(&a.id);
        Ok(Some(WatchView {
            enabled: a.enabled,
            config: serde_json::from_value(a.action.config.clone()).map_err(|e| format!("unreadable settings: {e}"))?,
            checked_ms: status.checked_ms,
            problem: status.problem.filter(|_| a.enabled),
            last_run: self.last_run(&a.id)?,
            id: a.id,
        }))
    }

    /// Makes the watch on first use, else replaces its settings; on/off as given.
    pub fn save_lotusbot_watch(&self, form: WatchForm) -> Result<WatchView, String> {
        if let Some(unknown) = form.config.sources.keys().find(|id| self.watch.watcher.source(id).is_none()) {
            return Err(format!("LotusBot cannot watch {unknown}"));
        }
        let new = new_watch(&form.config)?;
        let (id, was_on) = match self.the_one(KIND)? {
            Some(existing) => {
                self.store.replace_definition(&existing.id, new).map_err(|e| e.to_string())?;
                (existing.id, existing.enabled)
            }
            None => (self.store.create_automation(new, SystemClock.now_ms()).map_err(|e| e.to_string())?.id, true),
        };
        // Turning it on starts its clock again, so only a real change does.
        if was_on != form.enabled {
            self.store.set_enabled(&id, form.enabled).map_err(|e| e.to_string())?;
        }
        self.changed();
        self.lotusbot_watch()?.ok_or_else(|| "the watch was not saved".into())
    }

    /// "Check now". What went wrong, if anything, is in the view.
    pub async fn check_lotusbot_watch(&self) -> Result<WatchView, String> {
        let a = self.the_one(KIND)?.filter(|a| a.enabled).ok_or("LotusBot is not watching")?;
        let _ = self.watch.watcher.check(&self.engine, &a, SystemClock.now_ms()).await;
        self.changed();
        self.lotusbot_watch()?.ok_or_else(|| "the watch is gone".into())
    }

    /// `None` when there is none, or the user wants no slip.
    pub fn latest_story(&self) -> Result<Option<LatestStory>, String> {
        let Some(view) = self.lotusbot_watch()?.filter(|v| v.config.slip) else { return Ok(None) };
        let Some(draft) = self.store.last_result(&view.id).map_err(|e| e.to_string())? else { return Ok(None) };
        let story = &draft.content["story"];
        // The user asked for a reminder, so it comes even when they switched the watch off since.
        let wanted = view.enabled || story["reminder"] == json!(true);
        if draft.kind != KIND || !story.is_object() || !wanted {
            return Ok(None);
        }
        Ok(Some(LatestStory { run_id: draft.run_id.clone(), story: story.clone() }))
    }

    pub fn story_projects(&self) -> Vec<StoryProject> {
        let folder = |cwd: &str| std::path::Path::new(cwd).file_name().map_or_else(|| cwd.to_string(), |n| n.to_string_lossy().into_owned());
        let named = |w: super::WorkspaceFolder| StoryProject { name: w.name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| folder(&w.cwd)), id: w.id };
        self.workspaces.all().into_iter().map(named).collect()
    }

    pub async fn act_on_story(&self, run_id: &str, signal: &str, act: StoryAct) -> Result<Outcomes, String> {
        let at_ms = SystemClock.now_ms();
        let watcher = &self.watch.watcher;
        let desk = &self.watch.desk;
        let gone = "LotusBot no longer watches the place this came from";
        let done = match act {
            StoryAct::Reply { text, remind_at, declines } => {
                let errands = &self.watch.errands;
                desk.once(run_id, signal, Deed::Reply, |s| async move {
                    watcher.source(&s.source).ok_or(gone)?.act(&s, Act::Reply { text: text.clone() }).await?;
                    // It went out: a reminder that cannot be kept must not make it look unsent.
                    if let Err(e) = desk.answered(run_id, signal, remind_at, at_ms) {
                        eprintln!("[automation] no reminder for a sent answer: {e}");
                    }
                    let asked = errand_id(run_id, signal);
                    if declines && matches!(errands.get(&asked), Ok(Some(_))) {
                        if let Err(e) = errands.act(&asked, ErrandAct::Cancel {}, at_ms) {
                            eprintln!("[automation] a declined request is still kept: {e}");
                        }
                    }
                    Ok(json!({ "text": text, "atMs": at_ms }))
                })
                .await
            }
            StoryAct::React { emoji } => {
                desk.once(run_id, signal, Deed::React, |s| async move {
                    watcher.source(&s.source).ok_or(gone)?.act(&s, Act::React { emoji }).await?;
                    Ok(json!({ "emoji": emoji, "atMs": at_ms }))
                })
                .await
            }
            StoryAct::Task { title, workspace_id } => {
                let app = self.app.clone();
                desk.once(run_id, signal, Deed::Task, |s| async move {
                    let task = create_task(CreateBridgeTaskInput {
                        workspace_id,
                        team_id: None,
                        title: title.trim().to_string(),
                        goal: format!("{}: {}\n\n{}", s.person, s.text, s.link),
                        knowledge: None,
                        assignees: vec![],
                        status: None,
                        priority: None,
                        subtasks: vec![],
                        due_date: None,
                        source: Some(TaskSource { kind: s.source.clone(), source_ref: s.link.clone(), label: format!("{}, {}", s.person, s.place) }),
                    })
                    .map_err(|e| e.to_string())?;
                    let _ = app.emit(crate::mcp_ipc::TASKS_CHANGED_EVENT, json!({ "workspaceId": task.workspace_id, "taskId": task.id }));
                    Ok(json!({ "taskId": task.id, "workspaceId": task.workspace_id, "number": task.number, "title": task.title, "atMs": at_ms }))
                })
                .await
            }
            StoryAct::Skip {} => {
                desk.once(run_id, signal, Deed::Skip, |_| async move {
                    desk.forget(run_id, signal)?;
                    Ok(json!({ "atMs": at_ms }))
                })
                .await
            }
            StoryAct::Remind { at_ms: at } => desk.remind(run_id, signal, at, at_ms),
            StoryAct::Forget {} => desk.forget(run_id, signal),
        };
        if done.is_ok() {
            self.changed();
        }
        done
    }
}

#[tauri::command]
pub async fn lotusbot_watch(app: AppHandle) -> Result<Option<WatchView>, AppError> {
    runtime(&app)?.lotusbot_watch().map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_save_watch(app: AppHandle, form: WatchForm) -> Result<WatchView, AppError> {
    runtime(&app)?.save_lotusbot_watch(form).map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_check_watch(app: AppHandle) -> Result<WatchView, AppError> {
    runtime(&app)?.check_lotusbot_watch().await.map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_latest_story(app: AppHandle) -> Result<Option<LatestStory>, AppError> {
    runtime(&app)?.latest_story().map_err(crate::error::other)
}

/// What the user already did with a story.
#[tauri::command]
pub async fn lotusbot_story_outcomes(app: AppHandle, run_id: String) -> Result<Outcomes, AppError> {
    runtime(&app)?.watch.desk.outcomes(&run_id).map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_story_projects(app: AppHandle) -> Result<Vec<StoryProject>, AppError> {
    Ok(runtime(&app)?.story_projects())
}

/// The user's click on a story. No agent can reach this: it is a window command, not an MCP tool.
#[tauri::command]
pub async fn lotusbot_story_act(app: AppHandle, run_id: String, signal: String, act: StoryAct) -> Result<Outcomes, AppError> {
    runtime(&app)?.act_on_story(&run_id, &signal, act).await.map_err(crate::error::other)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The acts as `domain/story/story.ts` sends them.
    #[test]
    fn a_click_reads_as_the_chat_sends_it() {
        let read = |act: Value| serde_json::from_value::<StoryAct>(act);
        assert!(matches!(read(json!({ "type": "reply", "text": "ok" })), Ok(StoryAct::Reply { remind_at: None, declines: false, .. })));
        assert!(matches!(read(json!({ "type": "reply", "text": "ok", "remindAt": 5 })), Ok(StoryAct::Reply { remind_at: Some(5), .. })));
        assert!(matches!(read(json!({ "type": "reply", "text": "no", "declines": true })), Ok(StoryAct::Reply { declines: true, .. })));
        assert!(matches!(read(json!({ "type": "remind", "atMs": 5 })), Ok(StoryAct::Remind { at_ms: 5 })));
        assert!(matches!(read(json!({ "type": "forget" })), Ok(StoryAct::Forget {})));
        assert!(read(json!({ "type": "reply", "text": "ok", "channel": "C1" })).is_err());
    }
}
