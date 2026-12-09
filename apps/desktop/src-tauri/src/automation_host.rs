//! Tauri side of the automation engine (ADR-0038).
//!
//! The engine itself lives in `crates/lotus-automation` and knows nothing
//! about Tauri. This module opens its database in Lotus's state dir, settles
//! runs a previous process left in flight, wires action kinds to the real
//! `gh` and agent CLIs with the user's login-shell environment, and turns
//! run results into UI events and OS notifications. The `#[tauri::command]`
//! wrappers in `lib.rs` call the functions here.

use crate::no_window::NoWindow;
use std::path::PathBuf;
use std::sync::Arc;

use lotus_automation::agent::{
    build_agent_command, CliAgentRunner, Preset, PresetLookup,
};
use lotus_automation::pane::{PaneAgentRunner, PaneOpener, PaneRequest, PendingPanes};
use lotus_automation::session::SessionKeeper;
use lotus_automation::authoring::Proposal;
use lotus_automation::github::{parse_gh_hosts, Gh, GhAccount, GhCli};
use lotus_automation::pr_review::{
    self, new_pr_review_automation, EditedReview, PrReviewAction, PrReviewForm, PrReviewLimits, SendError,
    SendRequest,
};
use lotus_automation::views::{AutomationView, DraftView, RunView};
use lotus_automation::{
    Clock, DraftStatus, Engine, EngineConfig, Notifier, Registry, RunReport, Store, Submitted, SystemClock,
};
use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::{paths, shell_env};

/// Fired whenever automations, runs or drafts change. No payload: listeners
/// re-read, so an event can never carry stale or sensitive data.
pub const CHANGED_EVENT: &str = "automation://changed";

/// Fired for each step a headless run takes: `{ runId, atMs, text }`. The
/// text is Lotus's one-line description of a tool call, built from what the
/// agent asked for (a command, a path, its own description of a step), so in
/// a review it can echo a PR's text: the UI shows it as plain text, as the
/// agent's report.
pub const STEP_EVENT: &str = "automation://step";
/// A held action went (or failed) after its Undo window; the card that sent it may be gone.
pub const OUTBOX_EVENT: &str = "automation://outbox";

/// What became of a held action once it went.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutboxOutcome {
    pub draft_id: String,
    pub kind: lotus_automation::outbox::HeldKind,
    pub ok: bool,
    /// Why it did not go, or what happened after (a Slack reply that failed).
    pub message: Option<String>,
    /// Where it went (the GitHub review), when there is a link.
    pub url: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct StepEvent<'a> {
    run_id: &'a str,
    at_ms: i64,
    text: &'a str,
}

pub struct AutomationRuntime {
    store: Arc<Store>,
    /// Runs waiting on a pane: the frontend reports it opened, the agent submits.
    panes: Arc<PendingPanes>,
    engine: Arc<Engine>,
    github: Arc<GhCli>,
    app: AppHandle,
    slack: crate::automation_slack::SlackHost,
    /// Lotus's own Google sign-in, for Sheets and Drive outputs.
    google: crate::automation_google::GoogleHost,
    /// The frontend's local workspaces, for runs in a project.
    workspaces: Arc<KnownWorkspaces>,
    /// Each recent run's latest steps.
    activity: Arc<lotus_automation::activity::ActivityLog>,
    /// The last Ask a notification was shown for, until a window's focus takes it.
    ask_notice: Arc<lotus_automation::ask::AskNotice>,
    /// Where else reviews are asked for, polled: GitHub's review requests (ADR-0041).
    requests: Arc<lotus_automation::sources::Poller>,
    /// Runs the last shutdown cut off, run again once the app is up.
    resumable: std::sync::Mutex<Vec<lotus_automation::Resumable>>,
    /// Review worktrees, counted for the UI.
    prefetch: Arc<lotus_automation::pr_review::Prefetch>,
    /// Actions held a moment before they go, for Undo. Memory only: a quit cancels them.
    outbox: lotus_automation::outbox::Outbox,
    /// Starts each build's agent: sealed, headless, no tools (`lotus_automation::builder`).
    builder_runner: Arc<CliAgentRunner>,
    /// Automations being built by saying them, by build id. Memory only.
    builds: std::sync::Mutex<std::collections::HashMap<String, Build>>,
    /// Each build's one agent process, alive for the whole build; dropping it kills it.
    build_agents: std::sync::Mutex<std::collections::HashMap<String, Arc<tokio::sync::Mutex<lotus_automation::agent::StreamAgent>>>>,
    /// Runs a scheduled prompt once for a build's dry run: no history, sessions or Google, so it
    /// keeps nothing and sends nothing (`dry_run` in its payload does the rest).
    trial_action: Arc<lotus_automation::agent_prompt::AgentPromptAction>,
    /// Each build's dry run while it runs; closing the build stops it (and its agent).
    build_trials: std::sync::Mutex<std::collections::HashMap<String, tokio::task::AbortHandle>>,
}

/// One automation being built in the Automations surface.
#[derive(Debug, Clone, Default)]
struct Build {
    messages: Vec<lotus_automation::builder::BuildMessage>,
    /// The agent's last proposal that validated.
    proposal: Option<serde_json::Value>,
    name: Option<String>,
    /// Why the agent's latest proposal was refused, for its next turn.
    problem: Option<String>,
    ready: bool,
    /// What the user changed in the sentence themselves since the agent's last turn, told to it next.
    edits: Vec<String>,
    /// Form fields the user set in the panel: kept over every later proposal of the agent's.
    locked: serde_json::Map<String, serde_json::Value>,
    /// The agent is answering: a change made now would be overwritten by its turn.
    turning: bool,
    /// The last dry run of the proposal as it stands; dropped when the proposal changes.
    trial: Option<BuildTrial>,
    trying: bool,
}

/// What a dry run found (redesign › 8c). A scheduled prompt ran once: its result, or why not. A
/// review read each watched repository as its account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildTrial {
    pub ok: bool,
    pub summary: String,
    /// The scheduled prompt's result, as it would have been delivered.
    pub text: Option<String>,
    /// A review's repositories, one line each.
    pub lines: Vec<BuildCheck>,
}

/// A build as the surface draws it: the conversation, the sentence so far and its checks.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildView {
    pub id: String,
    pub messages: Vec<lotus_automation::builder::BuildMessage>,
    /// The automation as it would be saved; `None` until the agent proposed one that validates.
    pub preview: Option<AutomationView>,
    pub problem: Option<String>,
    pub ready: bool,
    pub checks: Vec<BuildCheck>,
    /// The proposal's form, so the sentence's own editors start from what it holds.
    pub form: Option<serde_json::Value>,
    pub trial: Option<BuildTrial>,
    pub trying: bool,
}

/// Something that must hold before an automation can work, checked on this machine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildCheck {
    pub label: String,
    pub ok: bool,
    pub detail: String,
}

/// The review worktrees on disk now: normally 0, one per review while it runs.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewWorktreesView {
    pub count: usize,
    pub bytes: u64,
}

pub fn database_path() -> PathBuf {
    paths::lotus_state_dir().join("automations.db")
}

/// Where an automation's runs work when it names no folder: one empty folder
/// per automation, kept, because `--resume` finds a session only from there.
fn runs_folder() -> PathBuf {
    paths::lotus_state_dir().join("automation-runs")
}

/// Opens the store and builds the engine. Must run before anything submits
/// work, so interrupted runs are settled before new ones can be claimed.
pub fn start(app: &AppHandle) -> Result<AutomationRuntime, lotus_automation::Error> {
    let store = Arc::new(Store::open(&database_path())?);
    let resumable = store.reconcile_for_resume(SystemClock.now_ms())?;
    if !resumable.is_empty() {
        eprintln!("[automation] {} run(s) cut off by the last shutdown will run again", resumable.len());
    }
    let env = shell_env::login_env_without_unset();
    let github = Arc::new(GhCli::new(Gh::new("gh").with_base_env(env.clone())));
    let activity = Arc::new(lotus_automation::activity::ActivityLog::new(200, 30));
    let steps: lotus_automation::agent::StepSink = {
        let (activity, app) = (Arc::clone(&activity), app.clone());
        Arc::new(move |run_id: &str, text: String| {
            let at_ms = SystemClock.now_ms();
            let _ = app.emit(STEP_EVENT, StepEvent { run_id, at_ms, text: &text });
            activity.push(run_id, at_ms, text);
        })
    };
    // Each headless review works in its own worktree (ADR-0052 §2); a crash's leftovers go first.
    // Beside the state folder, not in it: a review may never read the state folder (it holds
    // Lotus's secrets), and a deny there also hid the review's own worktree (tested 2026-10-08).
    let state = paths::lotus_state_dir();
    let root = state.with_file_name(format!("{}-review-worktrees", state.file_name().unwrap_or_default().to_string_lossy()));
    // Worktrees made before the move.
    lotus_automation::pr_review::Prefetch::new(env.clone()).with_worktrees(state.join("review-worktrees")).sweep();
    let prefetch = Arc::new(lotus_automation::pr_review::Prefetch::new(env.clone()).with_worktrees(root));
    prefetch.sweep();
    // A headless review runs sandboxed with no token; it reads GitHub through this Lotus's MCP
    // server, as the automation's gh login (ADR-0052 §3).
    let claude_json = dirs::home_dir().unwrap_or_default().join(".claude.json");
    let headless = Arc::new(
        CliAgentRunner::new(delegation_presets(), env)
            .with_steps(steps)
            .with_review_mcp(claude_json, crate::mcp_config::mcp_server_key()),
    );
    let builder_runner = headless.clone();
    let workspaces = Arc::new(KnownWorkspaces::default());
    let panes = Arc::new(PendingPanes::default());
    // A run of an automation that asks for a pane opens one in its project; any other stays headless.
    let agent: Arc<dyn lotus_automation::agent::AgentRunner> = Arc::new(PaneAgentRunner::new(
        delegation_presets(),
        Arc::new(TauriPaneOpener(app.clone())),
        Arc::clone(&panes),
        headless,
        runs_folder().join("prompts"),
    ));
    let submit_tool = lotus_automation::pane::submit_tool(crate::mcp_config::mcp_server_key());
    let slack = crate::automation_slack::SlackHost::new();
    let google = crate::automation_google::GoogleHost::new();
    let sessions = Arc::new(SessionKeeper::new(Arc::clone(&store), runs_folder()));
    let trial_action = Arc::new(
        lotus_automation::agent_prompt::AgentPromptAction::new(github.clone(), agent.clone(), Arc::new(slack.messenger()))
            .with_workspaces(workspaces.clone()),
    );
    let registry = Registry::new()
        .with_action(
            PrReviewAction::new(github.clone(), agent.clone(), PrReviewLimits::default())
                // A review's skill must be one `claude` loads with `--setting-sources user`.
                .with_skill_check(Arc::new(|name: &str| lotus_automation::pr_review::skill::exists(&paths::claude_dir(), name)))
                .with_sessions(Arc::clone(&sessions))
                .with_submit_tool(submit_tool.clone())
                .with_workspaces(workspaces.clone())
                .with_history(Arc::clone(&store))
                .with_transcripts(Arc::new(HostTranscripts))
                .with_prefetch(Arc::clone(&prefetch))
                .with_threads(Arc::new(slack.thread_reader())),
        )
        .with_action(
            lotus_automation::agent_prompt::AgentPromptAction::new(github.clone(), agent, Arc::new(slack.messenger()))
                .with_google(Arc::new(google.writer()))
                .with_sessions(sessions)
                .with_submit_tool(submit_tool)
                .with_workspaces(workspaces.clone())
                .with_history(Arc::clone(&store))
                .with_transcripts(Arc::new(HostTranscripts))
                .with_lotusbot(Arc::new(ChatLotusBot(app.clone()))),
        )
        .with_action(
            // ADR-0056: fixed rules gather; one cheap, sealed model call writes the opening, only
            // when something is new.
            lotus_automation::morning_summary::MorningSummaryAction::new(
                Arc::new(crate::morning_brief::HostBriefSources { app: app.clone(), gh: github.clone() }),
                Arc::new(lotus_automation::morning_summary::AgentBriefWriter::new(Arc::new(cheap_runner()), "claude")),
                Arc::clone(&store),
            )
            .with_lotusbot(Arc::new(ChatLotusBot(app.clone()))),
        );
    let ask_notice = Arc::new(lotus_automation::ask::AskNotice::default());
    let engine = Engine::new(Arc::clone(&store), registry, Arc::new(SystemClock), EngineConfig::default())
        .with_notifier(Arc::new(TauriNotifier(app.clone(), Arc::clone(&ask_notice))));
    let gh: Arc<dyn lotus_automation::github::GitHub> = github.clone();
    let requests = Arc::new(lotus_automation::sources::Poller::new(
        Arc::clone(&store),
        Arc::clone(&gh),
        vec![Arc::new(lotus_automation::sources::GitHubRequests::new(gh))],
    ));
    Ok(AutomationRuntime {
        store,
        panes,
        engine: Arc::new(engine),
        github,
        app: app.clone(),
        slack,
        google,
        workspaces,
        activity,
        ask_notice,
        requests,
        resumable: std::sync::Mutex::new(resumable),
        prefetch,
        outbox: lotus_automation::outbox::Outbox::new(),
        builder_runner,
        builds: std::sync::Mutex::new(std::collections::HashMap::new()),
        build_agents: std::sync::Mutex::new(std::collections::HashMap::new()),
        trial_action,
        build_trials: std::sync::Mutex::new(std::collections::HashMap::new()),
    })
}

/// Asks the frontend, which owns the grid, to open a run's pane.
pub const OPEN_PANE_EVENT: &str = "automation://open-pane";

struct TauriPaneOpener(AppHandle);

impl PaneOpener for TauriPaneOpener {
    fn open(&self, request: &PaneRequest) -> Result<(), String> {
        self.0.emit(OPEN_PANE_EVENT, request).map_err(|e| format!("could not ask Lotus to open the pane: {e}"))
    }
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestBrief {
    pub automation: String,
    pub brief: serde_json::Value,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MorningSummaryView {
    pub id: String,
    pub enabled: bool,
    pub days: Vec<String>,
    pub time: String,
    pub prs: bool,
    pub chats: bool,
    pub tasks: bool,
    pub next_run_ms: Option<i64>,
    pub last_run: Option<MorningRunView>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MorningRunView {
    pub status: String,
    pub detail: Option<String>,
    pub at_ms: i64,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MorningSummaryForm {
    pub enabled: bool,
    pub days: Vec<String>,
    pub time: String,
    pub prs: bool,
    pub chats: bool,
    pub tasks: bool,
}

/// The "→ LotusBot" output (#385): posts a run's result into LotusBot's chat through the Chat
/// runtime, looked up on each post because it is managed after the automation host starts.
struct ChatLotusBot(AppHandle);

impl lotus_automation::agent_prompt::LotusBotPoster for ChatLotusBot {
    fn post(&self, post: lotus_automation::agent_prompt::LotusBotPost) -> lotus_automation::BoxFuture<Result<(), String>> {
        use tauri::Manager;
        let result = match self.0.try_state::<crate::chat_runtime::ChatRuntime>() {
            Some(chat) => chat.post_to_lotusbot(crate::chat_runtime::LotusBotPost {
                automation_id: post.automation_id,
                automation_name: post.automation_name,
                run_id: post.run_id,
                text: post.text,
                brief: post.brief,
            }),
            None => Err("Chat is not running".into()),
        };
        Box::pin(async move { result })
    }
}

/// A conversation's transcript is on disk when the agent's project folder for `cwd` lists it.
struct HostTranscripts;

impl lotus_automation::session::Transcripts for HostTranscripts {
    fn exists(&self, cwd: &str, session_id: &str) -> bool {
        crate::fs_browse::list_claude_sessions(cwd.to_string()).iter().any(|id| id == session_id)
    }
}

struct TauriNotifier(AppHandle, Arc<lotus_automation::ask::AskNotice>);

impl Notifier for TauriNotifier {
    fn run_finished(&self, report: &RunReport) {
        use tauri::Manager;
        use tauri_plugin_notification::NotificationExt;
        let _ = self.0.emit(CHANGED_EVENT, ());
        // Auto mode: a finished review is posted now, without Send (ADR-0042, amended 2026-10-14).
        if let (lotus_automation::RunStatus::Succeeded, Some(draft_id)) = (report.status, &report.draft_id) {
            let (app, draft_id) = (self.0.clone(), draft_id.clone());
            tauri::async_runtime::spawn(async move {
                if let Some(runtime) = app.try_state::<AutomationRuntime>() {
                    runtime.auto_send(&draft_id).await;
                }
            });
        }
        let Some((title, body)) = lotus_automation::notification_text(report) else {
            return;
        };
        if let Err(e) = self.0.notification().builder().title(title).body(body).show() {
            eprintln!("[automation] notification failed: {e}");
            return;
        }
        // The plugin reports no click on macOS: a window gaining focus soon after this is read as
        // following it (PLAN §8 Q10, `window_focused`).
        if let (lotus_automation::RunStatus::Asked, Some(ask_id)) = (report.status, &report.draft_id) {
            self.1.notified(ask_id, SystemClock.now_ms());
            eprintln!("[automation] notified Ask {ask_id}: a Lotus window focused within 10 minutes opens it");
        }
    }
}

/// Tells one window to open Automation › Inbox on an Ask: `{ askId, window }` (its label).
pub const OPEN_ASK_EVENT: &str = "automation://open-ask";

/// A window gained focus: when an Ask's notification was shown moments ago, that window opens it.
pub fn window_focused(window: &tauri::Window) {
    use tauri::Manager;
    let Some(runtime) = window.try_state::<AutomationRuntime>() else { return };
    let Some(ask_id) = runtime.ask_notice.take_on_focus(SystemClock.now_ms()) else { return };
    eprintln!("[automation] window {} focused after the notification: opening Ask {ask_id}", window.label());
    let payload = serde_json::json!({ "askId": ask_id, "window": window.label() });
    if let Err(e) = runtime.app.emit(OPEN_ASK_EVENT, payload) {
        eprintln!("[automation] could not ask the window to open Ask {ask_id}: {e}");
    }
}

impl AutomationRuntime {
    fn slack_deps(&self) -> crate::automation_slack::SlackDeps {
        crate::automation_slack::SlackDeps {
            store: Arc::clone(&self.store),
            engine: Arc::clone(&self.engine),
            github: Arc::clone(&self.github),
            app: self.app.clone(),
        }
    }

    /// Runs again, once, what the last shutdown cut off. Called once, after start.
    pub async fn resume_interrupted(&self) {
        let runs = std::mem::take(&mut *self.resumable.lock().unwrap_or_else(|p| p.into_inner()));
        if self.engine.resume(runs).await > 0 {
            self.changed();
        }
    }

    /// Runs due schedules, and asks the request sources that are due. Called on a ~30 s tick from app start.
    pub async fn tick(&self) {
        let now = SystemClock.now_ms();
        let started = lotus_automation::scheduler::tick(&self.store, &self.engine, now).await
            + self.requests.tick(&self.engine, now).await;
        if started > 0 {
            self.changed();
        }
    }

    pub fn create_agent_prompt(&self, form: lotus_automation::agent_prompt::AgentPromptForm) -> Result<AutomationView, String> {
        let new = lotus_automation::agent_prompt::new_agent_prompt_automation(form)?;
        let created = self.store.create_automation(new, SystemClock.now_ms()).map_err(|e| e.to_string())?;
        self.changed();
        Ok(AutomationView::from(&created))
    }

    pub fn list_results(&self, limit: usize) -> Result<Vec<DraftView>, String> {
        let results = self.store.list_results("agent_prompt", limit.min(200)).map_err(|e| e.to_string())?;
        Ok(results.iter().map(DraftView::from).collect())
    }

    /// The exact Slack text a scheduled-prompt result would post as, for the Inbox preview.
    pub fn preview_result(&self, draft_id: &str, text: &str) -> Result<String, String> {
        let draft = self.store.get_draft(draft_id).map_err(|e| e.to_string())?.ok_or("no such result")?;
        lotus_automation::agent_prompt::slack_text(&self.store, &draft, text)
    }

    /// Posts a waiting scheduled-prompt result to its Slack channel.
    pub async fn send_result(&self, draft_id: &str, text: Option<String>) -> Result<(), String> {
        let web = self.slack.web().ok_or("Slack is not connected")?;
        let result = lotus_automation::agent_prompt::send_result(&self.store, &web, draft_id, text.as_deref()).await;
        self.changed();
        result
    }

    /// Starts the Slack session from saved tokens. Called once at app start.
    pub async fn resume_slack(&self) {
        self.slack.resume(self.slack_deps()).await;
    }

    pub fn slack_status(&self) -> crate::automation_slack::SlackStatusView {
        self.slack.status()
    }

    pub async fn slack_connect(
        &self,
        app_token: &str,
        user_token: &str,
    ) -> Result<crate::automation_slack::SlackStatusView, String> {
        let status = self.slack.connect(self.slack_deps(), app_token, user_token).await?;
        self.changed();
        Ok(status)
    }

    /// Saves the Lotus bot's token beside the others (CoS 11).
    pub async fn slack_set_bot_token(&self, bot_token: &str) -> Result<crate::automation_slack::SlackStatusView, String> {
        self.slack.set_bot_token(&self.app, bot_token).await
    }

    /// The emoji a Slack review request shows for each state (Connectors → Slack).
    pub fn slack_reactions(&self) -> crate::automation_slack::SlackReactionsView {
        self.slack.reactions()
    }

    /// The workspace's custom emoji for the reaction picker; `refresh` skips the cache.
    pub async fn slack_emoji(&self, refresh: bool) -> Result<crate::automation_slack::SlackEmojiView, String> {
        self.slack.emoji(refresh).await
    }

    pub fn slack_set_reactions(
        &self,
        reactions: lotus_automation::slack::StatusReactions,
    ) -> Result<crate::automation_slack::SlackReactionsView, String> {
        self.slack.set_reactions(&self.app, reactions)
    }

    /// One DM from the bot now, to see it ping the phone.
    pub async fn slack_test_bot(&self) -> Result<(), String> {
        self.slack.test_bot().await
    }

    /// The bot client and the user's Slack id it DMs, for the Chief of Staff's alerts.
    pub fn slack_bot_target(&self) -> Option<(lotus_automation::slack::web::SlackWeb, String)> {
        self.slack.bot_target()
    }

    /// The user-token client, for the Chief of Staff's Slack thread replies (CoS 12).
    pub fn slack_user_web(&self) -> Option<lotus_automation::slack::web::SlackWeb> {
        self.slack.web()
    }

    pub async fn slack_check_now(&self) -> Result<crate::automation_slack::SlackStatusView, String> {
        self.slack.check_now().await
    }

    pub fn slack_disconnect(&self) -> Result<(), String> {
        self.slack.disconnect(&self.app)
    }

    pub fn google_status(&self) -> crate::automation_google::GoogleStatusView {
        self.google.status()
    }

    pub async fn google_connect(&self) -> Result<crate::automation_google::GoogleStatusView, String> {
        self.google.connect(&self.app).await
    }

    pub fn google_cancel_connect(&self) {
        self.google.cancel_connect(&self.app)
    }

    pub async fn google_disconnect(&self) -> Result<(), String> {
        self.google.disconnect(&self.app).await
    }

    /// Readies an `agent_prompt` form's Google outputs before it is saved, from the panel or an
    /// agent alike: Google must be connected (PLAN G18), and a sheet id of `"new"` becomes a sheet
    /// Lotus creates now — named after the automation, the columns as its header — but only once
    /// the rest of the form is valid, so a refused form leaves no stray sheet behind.
    pub async fn google_prepare_form(&self, kind: &str, form: &mut serde_json::Value) -> Result<(), String> {
        let connected = self.google.status().state == "connected";
        lotus_automation::google::output::ready_form(kind, form, connected, |name, tab, columns| async move {
            self.google.create_sheet(&name, &tab, &columns).await.map(|s| s.id)
        })
        .await
    }

    /// The Google Picker: an existing sheet or folder the user chooses in the browser.
    pub async fn google_pick(&self, kind: &str) -> Result<crate::automation_google::PickedView, String> {
        let pick = match kind {
            "sheet" => lotus_automation::google::auth::Pick::Sheet,
            "folder" => lotus_automation::google::auth::Pick::Folder,
            other => return Err(format!("pick: {other:?} is not sheet or folder")),
        };
        self.google.pick(&self.app, pick).await
    }

    pub async fn google_resend(&self, draft_id: &str) -> Result<serde_json::Value, String> {
        self.google.resend(&self.store, draft_id, &self.app).await
    }

    pub async fn slack_channels(&self) -> Result<Vec<lotus_automation::slack::web::SlackChannel>, String> {
        self.slack.channels().await
    }

    pub async fn slack_usergroups(&self) -> Result<Vec<lotus_automation::slack::web::SlackUserGroup>, String> {
        self.slack.usergroups().await
    }

    pub async fn slack_user_names(&self, ids: Vec<String>) -> Result<std::collections::HashMap<String, String>, String> {
        self.slack.user_names(ids).await
    }

    /// `channels` empty → back to a manual (Run now only) trigger.
    pub fn set_slack_trigger(&self, automation_id: &str, channels: Vec<String>, team: Option<String>) -> Result<AutomationView, String> {
        let existing = self.store.get_automation(automation_id).map_err(|e| e.to_string())?.ok_or("no such automation")?;
        // Moving Slack, or stopping it, leaves what else the review is asked from.
        let trigger =
            lotus_automation::sources::keep_sources(lotus_automation::authoring::slack_trigger(channels, team)?, &existing.trigger);
        self.store.set_trigger(automation_id, &trigger).map_err(|e| e.to_string())?;
        self.changed();
        let automation = self.store.get_automation(automation_id).map_err(|e| e.to_string())?.ok_or("no such automation")?;
        Ok(AutomationView::from(&automation))
    }

    /// Turns request source `source` (`github`) on with `settings`, or off with `None`, for a PR review.
    pub fn set_request_source(&self, automation_id: &str, source: &str, settings: Option<serde_json::Value>) -> Result<AutomationView, String> {
        let existing = self.store.get_automation(automation_id).map_err(|e| e.to_string())?.ok_or("no such automation")?;
        if existing.action.kind != "pr_review" {
            return Err(format!("{source}: only a PR review is asked for reviews there"));
        }
        let known = self.requests.sources().iter().find(|s| s.key() == source).ok_or_else(|| format!("{source}: not a request source"))?;
        if let Some(settings) = &settings {
            known.check(settings)?;
        }
        let trigger = lotus_automation::sources::with_source(&existing.trigger, source, settings)?;
        self.store.set_trigger(automation_id, &trigger).map_err(|e| e.to_string())?;
        self.changed();
        let automation = self.store.get_automation(automation_id).map_err(|e| e.to_string())?.ok_or("no such automation")?;
        Ok(AutomationView::from(&automation))
    }

    /// An agent's new automation (MCP), saved OFF until the user turns it on.
    pub fn propose(&self, proposal: Proposal) -> Result<AutomationView, String> {
        self.check_project(&proposal)?;
        let created = lotus_automation::authoring::propose(&self.store, proposal, SystemClock.now_ms())?;
        self.changed();
        Ok(AutomationView::from(&created))
    }

    /// An agent's change to an automation (MCP); switches it OFF again.
    pub fn revise(&self, automation_id: &str, proposal: Proposal) -> Result<AutomationView, String> {
        self.check_project(&proposal)?;
        let revised = lotus_automation::authoring::revise(&self.store, automation_id, proposal)?;
        self.changed();
        Ok(AutomationView::from(&revised))
    }

    pub fn delete_automation(&self, automation_id: &str) -> Result<bool, String> {
        let deleted = self.store.delete_automation(automation_id).map_err(|e| e.to_string())?;
        self.changed();
        Ok(deleted)
    }

    /// "Run now" on a scheduled prompt.
    pub async fn run_scheduled_now(&self, automation_id: &str) -> Result<RunNowView, String> {
        let submitted = lotus_automation::scheduler::run_now(&self.engine, automation_id, SystemClock.now_ms())
            .await
            .map_err(|e| e.to_string())?;
        self.changed();
        Ok(match submitted {
            Submitted::Started { run_id } => RunNowView::Started { run_id },
            Submitted::Duplicate { existing_run_id } => RunNowView::Duplicate { run_id: existing_run_id },
        })
    }

    /// The user edits the prompt (or review instructions) in place.
    pub fn update_prompt(&self, automation_id: &str, text: &str) -> Result<AutomationView, String> {
        let updated = lotus_automation::authoring::set_prompt_text(&self.store, automation_id, text)?;
        self.changed();
        Ok(AutomationView::at(&updated, SystemClock.now_ms()))
    }

    /// The user picks another agent, model, effort or account in place.
    pub fn update_agent(&self, automation_id: &str, reference: &str) -> Result<AutomationView, String> {
        let updated = lotus_automation::authoring::set_agent(&self.store, automation_id, reference)?;
        self.changed();
        Ok(AutomationView::at(&updated, SystemClock.now_ms()))
    }

    /// The user edits the whole definition from the panel's form; on/off is kept.
    pub fn edit(&self, automation_id: &str, kind: String, form: serde_json::Value) -> Result<AutomationView, String> {
        let proposal = Proposal { kind, form, slack: None, github: None };
        let updated = lotus_automation::authoring::edit_by_user(&self.store, automation_id, proposal)?;
        self.changed();
        Ok(AutomationView::at(&updated, SystemClock.now_ms()))
    }

    /// Settings › LotusBot › Morning summary (#388): the one `morning_summary` automation, if any.
    /// The last morning brief that was posted, for the card that shows it over the window
    /// (mockups/lotusbot-brief-arrival.html). Which ones the user has seen is the UI's to keep.
    pub fn latest_brief(&self) -> Result<Option<LatestBrief>, String> {
        use lotus_automation::morning_summary::KIND;
        let automations = self.store.list_automations().map_err(|e| e.to_string())?;
        let Some(a) = automations.into_iter().find(|a| a.action.kind == KIND) else { return Ok(None) };
        let Some(draft) = self.store.last_result(&a.id).map_err(|e| e.to_string())? else { return Ok(None) };
        let brief = &draft.content["brief"];
        if draft.kind != KIND || !brief.is_object() {
            return Ok(None);
        }
        Ok(Some(LatestBrief { automation: a.name, brief: brief.clone() }))
    }

    pub fn morning_summary(&self) -> Result<Option<MorningSummaryView>, String> {
        use lotus_automation::morning_summary::KIND;
        let automations = self.store.list_automations().map_err(|e| e.to_string())?;
        let Some(a) = automations.into_iter().find(|a| a.action.kind == KIND) else { return Ok(None) };
        let config: lotus_automation::morning_summary::MorningConfig = serde_json::from_value(a.action.config.clone()).unwrap_or_default();
        let schedule = a.trigger.config.get("cron").and_then(|c| c.as_str()).and_then(lotus_automation::morning_summary::simple_schedule);
        let (days, time) = schedule.unwrap_or_else(|| (Vec::new(), String::new()));
        let now = SystemClock.now_ms();
        let last_run = self
            .store
            .list_runs(200)
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|e| e.run.automation_id == a.id)
            .map(|e| MorningRunView {
                status: format!("{:?}", e.run.status).to_lowercase(),
                detail: e.run.detail,
                at_ms: e.run.finished_at_ms.unwrap_or(e.run.created_at_ms),
            });
        Ok(Some(MorningSummaryView {
            id: a.id.clone(),
            enabled: a.enabled,
            days,
            time,
            prs: config.prs,
            chats: config.chats,
            tasks: config.tasks,
            next_run_ms: if a.enabled { lotus_automation::views::next_run_ms(&a, now) } else { None },
            last_run,
        }))
    }

    /// Creates the morning summary on first use, else replaces its schedule and lists; on/off as given.
    pub fn save_morning_summary(&self, form: MorningSummaryForm) -> Result<MorningSummaryView, String> {
        use lotus_automation::morning_summary::{new_morning_summary, MorningConfig};
        let config = MorningConfig { prs: form.prs, chats: form.chats, tasks: form.tasks };
        let days: Vec<&str> = form.days.iter().map(String::as_str).collect();
        let new = new_morning_summary(&days, &form.time, &system_timezone(), &config)?;
        let id = match self.morning_summary()? {
            Some(existing) => {
                self.store.replace_definition(&existing.id, new).map_err(|e| e.to_string())?;
                existing.id
            }
            None => self.store.create_automation(new, SystemClock.now_ms()).map_err(|e| e.to_string())?.id,
        };
        self.store.set_enabled(&id, form.enabled).map_err(|e| e.to_string())?;
        self.changed();
        self.morning_summary()?.ok_or_else(|| "the morning summary was not saved".into())
    }

    /// The user's switch. Never reachable from MCP: an agent cannot turn an automation on.
    pub fn set_enabled(&self, automation_id: &str, enabled: bool) -> Result<AutomationView, String> {
        self.store.set_enabled(automation_id, enabled).map_err(|e| e.to_string())?;
        self.changed();
        let automation = self.store.get_automation(automation_id).map_err(|e| e.to_string())?.ok_or("no such automation")?;
        Ok(AutomationView::from(&automation))
    }

    /// What an agent may fill a proposal with: preset ids, GitHub accounts,
    /// projects, MCP servers, Slack channel and user group ids, and the time
    /// zone to schedule in. Names and ids only — no tokens.
    pub async fn authoring_options(&self) -> serde_json::Value {
        let slack = self.slack.status();
        let connected = slack.state == "connected";
        let (channels, usergroups) = if connected {
            (
                self.slack.channels().await.map_or_else(|e| serde_json::json!({ "error": e }), |c| serde_json::json!(c)),
                self.slack.usergroups().await.map_or_else(|e| serde_json::json!({ "error": e }), |g| serde_json::json!(g)),
            )
        } else {
            (serde_json::json!([]), serde_json::json!([]))
        };
        serde_json::json!({
            "kinds": lotus_automation::authoring::KINDS,
            "timezone": system_timezone(),
            "google": {
                "state": self.google.status().state,
                "email": self.google.status().email,
                "note": "googleSheet.spreadsheetId \"new\" makes a sheet on save; googleDrive.folderId \"root\" is My Drive",
            },
            "presets": list_presets(),
            "githubAccounts": list_gh_accounts(),
            "projects": projects_option(&self.workspaces.all()),
            "repos": repos_option(&self.workspaces.all()).await,
            "mcpServers": {
                "allow": list_mcp_servers(),
                "note": "Values for pr_review mcpTools: a whole server (mcp__server) or one tool (mcp__server__tool). \
                         claude.ai connectors (mcp__claude_ai_<Name>__…) and plugin servers (mcp__plugin_<plugin>_<server>__…) \
                         are not listed here. Suggest only tools that read.",
            },
            "slack": {
                "connected": connected,
                "warning": slack_warning(&slack.state),
                "userId": slack.user_id,
                "channels": channels,
                "usergroups": usergroups,
            },
        })
    }

    /// An agent's `workspaceId` must be a project the rail holds: a guessed id would save
    /// an automation whose runs fail later, far from the conversation that wrote it.
    fn check_project(&self, proposal: &Proposal) -> Result<(), String> {
        let Some(id) = proposal.form.get("workspaceId").and_then(|v| v.as_str()).map(str::trim).filter(|id| !id.is_empty())
        else {
            return Ok(());
        };
        if self.workspaces.all().iter().any(|w| w.id == id) {
            return Ok(());
        }
        Err(format!(
            "workspaceId: {id:?} is not a Lotus project on this machine; use an id from projects in lotus_automation_options, \
             or leave it out"
        ))
    }

    fn changed(&self) {
        let _ = self.app.emit(CHANGED_EVENT, ());
    }

    pub fn list_automations(&self) -> Result<Vec<AutomationView>, String> {
        let all = self.store.list_automations().map_err(|e| e.to_string())?;
        let now = SystemClock.now_ms();
        Ok(all.iter().map(|a| AutomationView::at(a, now)).collect())
    }

    pub fn create_pr_review(&self, form: PrReviewForm) -> Result<AutomationView, String> {
        let new = new_pr_review_automation(form)?;
        let created = self.store.create_automation(new, SystemClock.now_ms()).map_err(|e| e.to_string())?;
        self.changed();
        Ok(AutomationView::from(&created))
    }

    pub async fn run_review_round(&self, automation_id: &str, url: &str, rereview: bool, feedback: &str) -> Result<RunNowView, String> {
        let automation = self
            .store
            .get_automation(automation_id)
            .map_err(|e| e.to_string())?
            .ok_or("no such automation")?;
        let submitted = if rereview {
            pr_review::review_again(&self.engine, &self.store, self.github.as_ref(), &automation, url, feedback).await
        } else { pr_review::run_now(&self.engine, &self.store, self.github.as_ref(), &automation, url).await }.map_err(|e| e.to_string())?;
        self.changed();
        Ok(match submitted {
            Submitted::Started { run_id } => RunNowView::Started { run_id },
            Submitted::Duplicate { existing_run_id } => RunNowView::Duplicate { run_id: existing_run_id },
        })
    }

    /// The frontend's local workspaces, replacing the last list it sent.
    pub fn set_workspaces(&self, workspaces: Vec<WorkspaceFolder>) {
        *self.workspaces.0.lock().unwrap_or_else(|p| p.into_inner()) = workspaces;
    }

    /// A recent run's steps so far (see [`STEP_EVENT`] for the ones that follow).
    pub fn review_worktrees(&self) -> ReviewWorktreesView {
        let (count, bytes) = self.prefetch.worktree_usage();
        ReviewWorktreesView { count, bytes }
    }

    /// gh, for LotusBot's GitHub read tools (#390).
    pub fn github_cli(&self) -> Arc<GhCli> {
        Arc::clone(&self.github)
    }

    /// A PR review agent's GitHub read, as `account` (see `GhCli::read_for_review`).
    pub async fn github_read(&self, account: &str, path: &str, paginate: bool) -> Result<String, String> {
        self.github.read_for_review(account, path, paginate).await
    }

    pub fn run_steps(&self, run_id: &str) -> Vec<lotus_automation::activity::Step> {
        self.activity.steps(run_id)
    }

    /// The frontend opened a run's pane in workspace `workspace_id`, at `cwd`.
    pub fn pane_opened(&self, token: &str, cwd: &str, workspace_id: &str) -> Result<(), String> {
        // Recorded first: reopening the run later needs the folder its session lives under.
        if let Err(e) = self.store.set_session_place(token, cwd, workspace_id) {
            eprintln!("[automation] could not record the pane folder of {token}: {e}");
        }
        self.panes.opened(token)
    }

    /// The frontend could not open a run's pane; the run fails with `reason`.
    pub fn pane_failed(&self, token: &str, reason: &str) -> Result<(), String> {
        self.panes.failed(token, reason)
    }

    /// The agent in a run's pane submitted its result (the MCP submit tool).
    pub fn submit(&self, token: &str, result: serde_json::Value) -> Result<(), String> {
        self.panes.submit(token, result)
    }

    /// `run_id`'s conversation as a chat thread: the messages of the session it worked in, read
    /// from the agent's transcript, and whether the user can write to it now.
    pub fn run_conversation(&self, run_id: &str) -> Result<RunConversationView, String> {
        let session = self
            .store
            .run_session(run_id)
            .map_err(|e| e.to_string())?
            .ok_or("this run kept no conversation")?;
        let (head, busy) = self.store.session_head(&session.id).map_err(|e| e.to_string())?.unwrap_or_else(|| (run_id.to_string(), false));
        let kind = self
            .store
            .get_run(&head)
            .map_err(|e| e.to_string())?
            .and_then(|run| self.store.get_automation(&run.automation_id).ok().flatten())
            .map(|a| a.action.kind);
        let file = crate::fs_browse::claude_session_file(&session.cwd, &session.id);
        let entries = match &file {
            Some(path) => {
                // A transcript is a few MB at most; one far larger is not read whole into the view.
                let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                if size > MAX_TRANSCRIPT_BYTES {
                    return Err("this conversation is too long to show here".into());
                }
                let text = std::fs::read_to_string(path).map_err(|e| format!("could not read the conversation: {e}"))?;
                lotus_automation::chat::conversation(&text)
            }
            None => vec![],
        };
        let why_not = if busy {
            None
        } else if file.is_none() {
            Some("This run's conversation was not saved (the agent did not start).".to_string())
        } else if !kind.as_deref().is_some_and(|k| lotus_automation::chat::CHAT_KINDS.contains(&k)) {
            Some("This kind of automation cannot be asked about its work.".to_string())
        } else {
            None
        };
        Ok(RunConversationView { run_id: head, running: busy, can_reply: !busy && why_not.is_none(), why_not, entries })
    }

    /// Sends the user's message to `run_id`'s agent; returns the run that answers it.
    pub async fn send_message(&self, run_id: &str, text: &str, key: &str) -> Result<String, String> {
        let result = lotus_automation::chat::send_message(&self.store, &self.engine, Some(&HostTranscripts), run_id, text, key).await;
        self.changed();
        result
    }

    pub fn list_runs(&self, limit: usize) -> Result<Vec<RunView>, String> {
        let runs = self.store.list_runs(limit.min(500)).map_err(|e| e.to_string())?;
        Ok(runs.iter().map(RunView::from).collect())
    }

    /// Answers an Automation Ask and starts its Follow-up Run; returns that run's id.
    pub async fn answer_ask(&self, ask_id: &str, choice: Option<&str>, note: &str) -> Result<String, String> {
        let result = lotus_automation::ask::answer_ask(&self.store, &self.engine, ask_id, choice, note).await;
        self.changed();
        result
    }

    /// Answered Asks, most recently answered first.
    pub fn list_answered_asks(&self, limit: usize) -> Result<Vec<DraftView>, String> {
        let answered = self.store.list_sent(lotus_automation::ASK_KIND, limit.min(200)).map_err(|e| e.to_string())?;
        Ok(answered.iter().map(DraftView::from).collect())
    }

    /// PR reviews already sent to GitHub, most recent first.
    pub fn list_sent_reviews(&self, limit: usize) -> Result<Vec<DraftView>, String> {
        let sent = self.store.list_sent("pr_review", limit.min(200)).map_err(|e| e.to_string())?;
        Ok(sent.iter().map(DraftView::from).collect())
    }

    pub fn review_room(&self, automation_id: &str, url: &str) -> Result<ReviewRoomView, String> {
        let pr = pr_review::parse_pr_url(url).ok_or("not a GitHub pull request URL")?;
        let automation = self.store.get_automation(automation_id).map_err(|e| e.to_string())?.ok_or("no such automation")?;
        if automation.action.kind != "pr_review" { return Err("not a PR review automation".into()); }
        let config: pr_review::PrReviewConfig = serde_json::from_value(automation.action.config).map_err(|e| e.to_string())?;
        if !pr_review::repo_is_watched(&config.repos, &pr.repo) { return Err("repository is not watched".into()); }
        let history = self.store.review_history(automation_id, &pr.repo, pr.number).map_err(|e| e.to_string())?;
        let feedback = self.store.review_feedback(automation_id, &pr_review::pr_key(&pr)).map_err(|e| e.to_string())?;
        Ok(ReviewRoomView { history: history.iter().map(DraftView::from).collect(), feedback })
    }

    pub fn list_drafts(&self) -> Result<Vec<DraftView>, String> {
        let drafts = self.store.list_drafts(DraftStatus::Pending).map_err(|e| e.to_string())?;
        Ok(drafts
            .iter()
            .map(|d| {
                let mut view = DraftView::from(d);
                if d.kind == "pr_review" {
                    view.slack_group = pr_review::slack_reply::send_group(&self.store, d).len();
                }
                view
            })
            .collect())
    }

    pub fn update_draft(&self, draft_id: &str, edited: EditedReview) -> Result<bool, String> {
        let Some(draft) = self.store.get_draft(draft_id).map_err(|e| e.to_string())? else {
            return Err("no such draft".into());
        };
        let mut content = draft.content;
        content["summary"] = serde_json::Value::String(edited.summary);
        content["comments"] = serde_json::to_value(edited.comments).map_err(|e| e.to_string())?;
        if let Some(reply) = edited.reply {
            let reply = pr_review::brief::keep_lead(reply, &content["reply"]);
            reply.check()?;
            content["reply"] = serde_json::to_value(reply).map_err(|e| e.to_string())?;
        }
        let saved = self.store.update_draft_content(draft_id, &content).map_err(|e| e.to_string())?;
        self.changed();
        Ok(saved)
    }

    /// Posts a finished review draft when its automation is in auto mode: GitHub as
    /// [`pr_review::auto`] decides, then its Slack thread. A draft the rules hold back stays
    /// pending, with the reason on it.
    pub async fn auto_send(&self, draft_id: &str) {
        let Ok(Some(draft)) = self.store.get_draft(draft_id) else { return };
        if draft.kind != "pr_review" || draft.status != DraftStatus::Pending {
            return;
        }
        let Ok(Some(automation)) = self.store.get_automation(&draft.automation_id) else { return };
        let Ok(config) = serde_json::from_value::<lotus_automation::pr_review::PrReviewConfig>(automation.action.config.clone()) else {
            return;
        };
        if !config.auto_send {
            return;
        }
        let now = SystemClock.now_ms();
        let outcome = pr_review::auto::send(&self.store, self.github.as_ref(), &config.account, draft_id, now).await;
        match outcome {
            Ok(pr_review::auto::Outcome::Sent { url, event, note }) => {
                eprintln!("[automation] auto mode posted {} as {}{}", draft.subject, event.as_str(), note.as_deref().map(|n| format!(" · {n}")).unwrap_or_default());
                if let Some(note) = note {
                    let _ = self.store.note_on_sent_draft(draft_id, "auto_note", serde_json::Value::String(note));
                }
                self.slack.react_after_send(&self.store, draft_id).await;
                if draft.content["slack"]["thread_ts"].is_string() {
                    let web = self.slack.web();
                    let slack = web.as_ref().map(|w| w as &dyn lotus_automation::slack::SlackApi);
                    let reply = pr_review::slack_reply::reply_after_send(&self.store, slack, draft_id, &url, None, SystemClock.now_ms()).await;
                    let _ = self.store.note_on_sent_draft(draft_id, "slack_reply", serde_json::Value::String(reply));
                }
            }
            Ok(pr_review::auto::Outcome::Held(reason)) => {
                eprintln!("[automation] auto mode held {}: {reason}", draft.subject);
                let mut content = draft.content.clone();
                content["auto_held"] = serde_json::Value::String(reason);
                let _ = self.store.update_draft_content(draft_id, &content);
            }
            Err(e) => eprintln!("[automation] auto mode could not post {}: {e}", draft.subject),
        }
        self.changed();
    }

    pub async fn send_draft(
        &self,
        draft_id: String,
        edited: Option<EditedReview>,
        send_even_if_stale: bool,
        reply_in_thread: bool,
        approve: bool,
        close_threads: bool,
        // The reviewer's own text for the request thread's message (ADR-0052 §8).
        slack_text: Option<String>,
        // Off: Slack only, nothing posted on GitHub.
        post_github: bool,
    ) -> Result<SendView, String> {
        if !post_github && !reply_in_thread {
            return Err("nothing to send: turn on GitHub or the Slack reply".into());
        }
        // Checked before GitHub: a refused text must not leave a review sent without its reply.
        let slack_text = slack_text.map(|t| pr_review::slack_reply::check_edited(&t)).transpose()?;
        let request = SendRequest { draft_id: draft_id.clone(), edited, send_even_if_stale, approve, request_changes: false, close_threads, post_github };
        let result = pr_review::send_draft(&self.store, self.github.as_ref(), request, SystemClock.now_ms()).await;
        let view = match result {
            Ok(url) => {
                self.slack.react_after_send(&self.store, &draft_id).await;
                // The review is on GitHub whatever happens next; a failed Slack reply is reported, not fatal.
                // A thread gets one message for all its reviews: this one may wait for the others.
                let web = self.slack.web();
                let slack = web.as_ref().map(|w| w as &dyn lotus_automation::slack::SlackApi);
                let now = SystemClock.now_ms();
                let slack_reply = if reply_in_thread {
                    Some(pr_review::slack_reply::reply_after_send(&self.store, slack, &draft_id, &url, slack_text.as_deref(), now).await)
                } else {
                    // No reply of its own: the replies it held up in its threads may go now.
                    if let Ok(Some(draft)) = self.store.get_draft(&draft_id) {
                        pr_review::slack_reply::release(&self.store, slack, &draft, now).await;
                    }
                    None
                };
                // Kept on the draft so the Sent list can say what happened after the panel moved on.
                let note = slack_reply.clone().map_or(serde_json::Value::Null, serde_json::Value::String);
                if let Err(e) = self.store.note_on_sent_draft(&draft_id, "slack_reply", note) {
                    eprintln!("[automation] could not note the Slack reply on draft {draft_id}: {e}");
                }
                Ok(SendView::Sent { url, slack_reply })
            }
            Err(SendError::Stale { reviewed, current }) => Ok(SendView::Stale { reviewed, current }),
            Err(e) => Err(e.to_string()),
        };
        // Only now: the panel re-reads on this event, and the Slack outcome must already be in.
        self.changed();
        view
    }

    /// "Send all" for the Slack thread `draft_id` was asked in: every pending review of that
    /// thread goes to GitHub, then the thread gets one message. Stops at the first that cannot be
    /// sent (stale, invalid); what was sent stays sent, and its reply waits.
    /// Never approves: an approval stays one explicit click per PR (ADR-0042). `close_threads`
    /// applies to each; a draft with no earlier findings has no thread to close.
    /// `slack_text` is used by the send that posts the thread's message, the last one.
    pub async fn send_all(
        &self,
        draft_id: String,
        reply_in_thread: bool,
        close_threads: bool,
        slack_text: Option<String>,
    ) -> Result<Vec<(String, SendView)>, String> {
        let slack_text = slack_text.map(|t| pr_review::slack_reply::check_edited(&t)).transpose()?;
        let draft = self.store.get_draft(&draft_id).map_err(|e| e.to_string())?.ok_or("no such draft")?;
        let mut sent = Vec::new();
        for id in pr_review::slack_reply::send_group(&self.store, &draft) {
            let view = self.send_draft(id.clone(), None, false, reply_in_thread, false, close_threads, slack_text.clone(), true).await?;
            let stop = !matches!(view, SendView::Sent { .. });
            sent.push((id, view));
            if stop {
                break;
            }
        }
        Ok(sent)
    }

    /// What the request thread of `draft_id` will be told if it is sent now (with `all`: its
    /// whole Send all group), or how many reviews still hold the message back.
    pub fn slack_preview(&self, draft_id: &str, all: bool) -> Result<pr_review::slack_reply::Preview, String> {
        let draft = self.store.get_draft(draft_id).map_err(|e| e.to_string())?.ok_or("no such draft")?;
        pr_review::slack_reply::preview(&self.store, &draft, all)
    }

    /// Posts the Slack replies `draft_id` holds now, without waiting for the rest of its thread.
    pub async fn reply_now(&self, draft_id: &str) -> String {
        let web = self.slack.web();
        let slack = web.as_ref().map(|w| w as &dyn lotus_automation::slack::SlackApi);
        let outcome = pr_review::slack_reply::reply_now(&self.store, slack, draft_id, SystemClock.now_ms()).await;
        if let Err(e) = self.store.note_on_sent_draft(draft_id, "slack_reply", serde_json::Value::String(outcome.clone())) {
            eprintln!("[automation] could not note the Slack reply on draft {draft_id}: {e}");
        }
        self.changed();
        outcome
    }

    pub async fn discard_draft(&self, draft_id: &str, reason: Option<&str>) -> Result<(), String> {
        match self.store.discard_draft_because(draft_id, reason, SystemClock.now_ms()).map_err(|e| e.to_string())? {
            Ok(()) => {
                // Dismissed: the replies it held up in its Slack threads may go now.
                if let Ok(Some(draft)) = self.store.get_draft(draft_id) {
                    let web = self.slack.web();
                    let slack = web.as_ref().map(|w| w as &dyn lotus_automation::slack::SlackApi);
                    pr_review::slack_reply::release(&self.store, slack, &draft, SystemClock.now_ms()).await;
                }
                self.changed();
                Ok(())
            }
            Err(status) => Err(format!("the draft is {} and cannot be discarded", status.as_str())),
        }
    }

    // ── Undo after Send: the outbox ────────────────────────────────────────────────────────
    //
    // Each `*_held` action checks first what would fail anyway (so the card still shows it), then
    // waits `outbox::HOLD` in the outbox, then does exactly what the plain action does. While held,
    // the item is listed by `outbox()` and the surfaces hide it; Undo puts it back as it was.

    /// What is held now, soonest first.
    pub fn outbox(&self) -> Vec<lotus_automation::outbox::HeldView> {
        self.outbox.list()
    }

    /// Takes back what `draft_id` holds. False: it already went, or nothing was held.
    pub fn undo_held(&self, draft_id: &str) -> bool {
        let undone = self.outbox.undo(draft_id);
        if undone {
            self.changed();
        }
        undone
    }

    /// Holds `draft_id` (and `others`) for the Undo window. True: go ahead. False: undone.
    async fn hold(&self, draft_id: &str, others: &[String], kind: lotus_automation::outbox::HeldKind) -> Result<bool, String> {
        let ticket = self
            .outbox
            .hold(draft_id, others, kind, SystemClock.now_ms(), lotus_automation::outbox::HOLD)
            .map_err(|_| "this is already on its way: press Undo first".to_string())?;
        // The surfaces re-read and hide it while it waits.
        self.changed();
        Ok(ticket.wait().await)
    }

    fn report(&self, draft_id: &str, kind: lotus_automation::outbox::HeldKind, outcome: Result<Option<String>, String>, message: Option<String>) {
        let (ok, url, message) = match outcome {
            Ok(url) => (true, url, message),
            Err(e) => (false, None, Some(e)),
        };
        let _ = self.app.emit(OUTBOX_EVENT, OutboxOutcome { draft_id: draft_id.to_string(), kind, ok, url, message });
    }

    /// Only a waiting item can be acted on; checked before it is held.
    fn check_pending(&self, draft_id: &str) -> Result<(), String> {
        let draft = self.store.get_draft(draft_id).map_err(|e| e.to_string())?.ok_or("no such item")?;
        if draft.status != DraftStatus::Pending {
            return Err(format!("this is {} already", draft.status.as_str()));
        }
        Ok(())
    }

    /// `send_draft`, held for Undo. A review that would be stale or refused says so at once.
    pub async fn send_draft_held(
        &self,
        draft_id: String,
        edited: Option<EditedReview>,
        send_even_if_stale: bool,
        reply_in_thread: bool,
        approve: bool,
        close_threads: bool,
        slack_text: Option<String>,
        post_github: bool,
    ) -> Result<SendView, String> {
        use lotus_automation::outbox::HeldKind;
        if !post_github && !reply_in_thread {
            return Err("nothing to send: turn on GitHub or the Slack reply".into());
        }
        if let Some(text) = &slack_text {
            pr_review::slack_reply::check_edited(text)?;
        }
        let request = SendRequest { draft_id: draft_id.clone(), edited: edited.clone(), send_even_if_stale, approve, request_changes: false, close_threads, post_github };
        match pr_review::check_send(&self.store, self.github.as_ref(), &request).await {
            Ok(()) => {}
            Err(SendError::Stale { reviewed, current }) => return Ok(SendView::Stale { reviewed, current }),
            Err(e) => return Err(e.to_string()),
        }
        let kind = if approve { HeldKind::Approve } else { HeldKind::Send };
        if !self.hold(&draft_id, &[], kind).await? {
            return Ok(SendView::Undone);
        }
        let view = self.send_draft(draft_id.clone(), edited, send_even_if_stale, reply_in_thread, approve, close_threads, slack_text, post_github).await;
        self.report_send(&draft_id, kind, &view);
        view
    }

    fn report_send(&self, draft_id: &str, kind: lotus_automation::outbox::HeldKind, view: &Result<SendView, String>) {
        let outcome = match view {
            Ok(SendView::Sent { url, slack_reply }) => {
                let note = slack_reply.as_deref().filter(|r| *r != "replied").map(|r| format!("Slack: {r}"));
                return self.report(draft_id, kind, Ok(Some(url.clone())), note);
            }
            Ok(SendView::Stale { reviewed, current }) => Err(format!("the pull request moved from {reviewed} to {current} since this review")),
            Ok(SendView::Undone) => return,
            Err(e) => Err(e.clone()),
        };
        self.report(draft_id, kind, outcome, None);
    }

    /// `send_all`, held for Undo, covering every review of the thread. Each is checked first.
    pub async fn send_all_held(
        &self,
        draft_id: String,
        reply_in_thread: bool,
        close_threads: bool,
        slack_text: Option<String>,
    ) -> Result<Vec<(String, SendView)>, String> {
        if let Some(text) = &slack_text {
            pr_review::slack_reply::check_edited(text)?;
        }
        let draft = self.store.get_draft(&draft_id).map_err(|e| e.to_string())?.ok_or("no such draft")?;
        let group = pr_review::slack_reply::send_group(&self.store, &draft);
        for id in &group {
            let request = SendRequest { draft_id: id.clone(), edited: None, send_even_if_stale: false, approve: false, request_changes: false, close_threads, post_github: true };
            match pr_review::check_send(&self.store, self.github.as_ref(), &request).await {
                Ok(()) => {}
                Err(SendError::Stale { reviewed, current }) => return Ok(vec![(id.clone(), SendView::Stale { reviewed, current })]),
                Err(e) => return Err(e.to_string()),
            }
        }
        let kind = lotus_automation::outbox::HeldKind::SendAll;
        if !self.hold(&draft_id, &group, kind).await? {
            return Ok(vec![(draft_id, SendView::Undone)]);
        }
        let sent = self.send_all(draft_id.clone(), reply_in_thread, close_threads, slack_text).await;
        let outcome = match &sent {
            Ok(views) => match views.iter().find(|(_, v)| !matches!(v, SendView::Sent { .. })) {
                Some((id, _)) => Err(format!("stopped before every review was sent: {id} moved since its review")),
                None => Ok(views.iter().find(|(id, _)| *id == draft_id).and_then(|(_, v)| match v {
                    SendView::Sent { url, .. } => Some(url.clone()),
                    _ => None,
                })),
            },
            Err(e) => Err(e.clone()),
        };
        self.report(&draft_id, kind, outcome, None);
        sent
    }

    /// `send_result`, held for Undo.
    pub async fn send_result_held(&self, draft_id: &str, text: Option<String>) -> Result<(), String> {
        self.slack.web().ok_or("Slack is not connected")?;
        self.check_pending(draft_id)?;
        let kind = lotus_automation::outbox::HeldKind::PostResult;
        if !self.hold(draft_id, &[], kind).await? {
            return Ok(());
        }
        let result = self.send_result(draft_id, text).await;
        self.report(draft_id, kind, result.clone().map(|()| None), None);
        result
    }

    /// `discard_draft`, held for Undo.
    pub async fn discard_draft_held(&self, draft_id: &str, reason: Option<&str>) -> Result<(), String> {
        self.check_pending(draft_id)?;
        let kind = lotus_automation::outbox::HeldKind::Discard;
        if !self.hold(draft_id, &[], kind).await? {
            return Ok(());
        }
        let result = self.discard_draft(draft_id, reason).await;
        self.report(draft_id, kind, result.clone().map(|()| None), None);
        result
    }

    /// `answer_ask`, held for Undo. Resolves to the Follow-up Run's id, or "" when undone.
    pub async fn answer_ask_held(&self, ask_id: &str, choice: Option<&str>, note: &str) -> Result<String, String> {
        self.check_pending(ask_id)?;
        let kind = lotus_automation::outbox::HeldKind::Answer;
        if !self.hold(ask_id, &[], kind).await? {
            return Ok(String::new());
        }
        let result = self.answer_ask(ask_id, choice, note).await;
        self.report(ask_id, kind, result.clone().map(|_| None), None);
        result
    }

    // ── Building an automation by saying it (redesign › 08) ─────────────────────────────────
    //
    // The agent replies with words and a proposal; nothing is saved until `build_finish`, which
    // the user's Turn on or Save keep off calls. A build lives in memory and is dropped on quit.

    /// Starts a build from what the user described; resolves after the agent's first turn.
    pub async fn build_start(&self, request: &str) -> Result<BuildView, String> {
        let id = uuid::Uuid::new_v4().to_string();
        self.builds_lock().insert(id.clone(), Build::default());
        self.build_say(&id, request).await
    }

    /// The user's next message (typed, or a quick reply); resolves after the agent's turn.
    pub async fn build_say(&self, build_id: &str, text: &str) -> Result<BuildView, String> {
        use lotus_automation::builder::{BuildMessage, BUILD_MESSAGE_CHARS};
        let text = text.trim();
        if text.is_empty() || text.chars().count() > BUILD_MESSAGE_CHARS {
            return Err(format!("a message needs 1 to {BUILD_MESSAGE_CHARS} characters"));
        }
        let mut build = {
            let mut builds = self.builds_lock();
            let build = builds.get_mut(build_id).ok_or("this build is gone; start again")?;
            if build.turning {
                return Err("the agent is still answering".into());
            }
            build.messages.push(BuildMessage::user(text));
            build.turning = true;
            build.clone()
        };

        // A refused proposal gets one more turn straight away, with the reason.
        for attempt in 0..2 {
            let message = (attempt == 0).then_some(text);
            let reply = self.build_turn(build_id, &build, message).await;
            let reply = match reply {
                Ok(reply) => reply,
                Err(e) => {
                    // The user's message stays; they can send again.
                    if let Some(kept) = self.builds_lock().get_mut(build_id) {
                        kept.turning = false;
                    }
                    return Err(format!("the agent did not answer: {e}"));
                }
            };
            build.edits.clear();
            // What the user set in the panel stands over whatever the agent re-sent.
            let mut reply = reply;
            if let Some(proposal) = reply.proposal.take() {
                let (kept, undone) = lotus_automation::builder::keep_locked(&proposal, &build.locked);
                build.edits.extend(undone);
                reply.proposal = Some(kept);
            }
            if let Some(name) = reply.name.clone() {
                build.name = Some(name);
            }
            let refused = match reply.proposal.clone().map(|p| self.preview_proposal(&p, build.name.as_deref())) {
                Some(Ok(_)) => {
                    build.proposal = reply.proposal.clone();
                    build.problem = None;
                    false
                }
                Some(Err(why)) => {
                    build.problem = Some(why);
                    true
                }
                None => false,
            };
            if refused && attempt == 0 {
                continue;
            }
            build.ready = reply.ready && build.proposal.is_some() && build.problem.is_none();
            build.messages.push(lotus_automation::builder::BuildMessage {
                from: lotus_automation::builder::Speaker::Agent,
                text: reply.say,
                replies: reply.replies,
            });
            break;
        }
        // Cancelled meanwhile: nothing to keep.
        build.turning = false;
        let mut builds = self.builds_lock();
        let Some(kept) = builds.get(build_id) else {
            return Err("this build was closed".into());
        };
        // A dry run may have started or ended during the turn; it holds while the proposal does.
        build.trying = kept.trying;
        build.trial = if build.proposal == kept.proposal { kept.trial.clone() } else { None };
        builds.insert(build_id.to_string(), build.clone());
        drop(builds);
        Ok(self.build_view(build_id, &build))
    }

    /// The user changes a word of the sentence themselves (`change`: form fields → values). It
    /// lands in the proposal at once when the result still validates, and the agent hears of it
    /// on its next turn.
    pub fn build_edit(&self, build_id: &str, change: &serde_json::Value) -> Result<BuildView, String> {
        let build = {
            let builds = self.builds_lock();
            builds.get(build_id).cloned().ok_or("this build is gone; start again")?
        };
        if build.turning {
            return Err("the agent is still answering; change it after its reply".into());
        }
        let proposal = build.proposal.as_ref().ok_or("nothing to change yet")?;
        let (next, notes) = lotus_automation::builder::apply_edit(proposal, change)?;
        self.preview_proposal(&next, build.name.as_deref())?;
        let mut builds = self.builds_lock();
        let kept = builds.get_mut(build_id).ok_or("this build was closed")?;
        if kept.turning {
            return Err("the agent is still answering; change it after its reply".into());
        }
        if let Some(fields) = change.as_object() {
            kept.locked.extend(fields.iter().map(|(k, v)| (k.clone(), v.clone())));
        }
        kept.proposal = Some(next);
        kept.problem = None;
        kept.trial = None;
        kept.edits.extend(notes);
        let kept = kept.clone();
        drop(builds);
        Ok(self.build_view(build_id, &kept))
    }

    /// Tries the proposal once, saving nothing (redesign › 8c): a scheduled prompt runs for real
    /// and hands back its result, sending nothing; a review reads each repository as its account.
    pub async fn build_try(&self, build_id: &str) -> Result<BuildView, String> {
        let (proposal, name) = {
            let mut builds = self.builds_lock();
            let build = builds.get_mut(build_id).ok_or("this build is gone; start again")?;
            if build.trying {
                return Err("it is already being tried".into());
            }
            let proposal = build.proposal.clone().ok_or("nothing to try yet: answer the agent first")?;
            build.trying = true;
            (proposal, build.name.clone())
        };
        let outcome = self.try_proposal(build_id, &proposal, name.as_deref()).await;
        let mut builds = self.builds_lock();
        let kept = builds.get_mut(build_id).ok_or("this build was closed")?;
        kept.trying = false;
        let trial = outcome.unwrap_or_else(|why| BuildTrial { ok: false, summary: why, text: None, lines: vec![] });
        // Changed meanwhile: this run tried something that is no longer there.
        if kept.proposal.as_ref() == Some(&proposal) {
            kept.trial = Some(trial);
        }
        let kept = kept.clone();
        drop(builds);
        Ok(self.build_view(build_id, &kept))
    }

    async fn try_proposal(&self, build_id: &str, proposal: &serde_json::Value, name: Option<&str>) -> Result<BuildTrial, String> {
        let parsed = lotus_automation::authoring::parse_proposal(with_name(proposal.clone(), name))?;
        self.check_project(&parsed)?;
        if parsed.kind == "pr_review" {
            let account = parsed.form["account"].as_str().unwrap_or_default().to_string();
            let repos: Vec<String> = parsed.form["repos"].as_array().into_iter().flatten().filter_map(|r| r.as_str().map(str::to_string)).collect();
            let mut lines = Vec::new();
            for repo in &repos {
                let line = match self.github.repo_access(&account, repo).await {
                    Ok(detail) => BuildCheck { label: repo.clone(), ok: true, detail },
                    Err(detail) => BuildCheck { label: repo.clone(), ok: false, detail },
                };
                lines.push(line);
            }
            let ok = !lines.is_empty() && lines.iter().all(|l| l.ok);
            let summary = if ok {
                format!("{account} can read every repository it watches")
            } else if lines.is_empty() {
                "it watches no repository yet".to_string()
            } else {
                format!("{account} cannot read every repository it watches")
            };
            return Ok(BuildTrial { ok, summary, text: None, lines });
        }

        let new = lotus_automation::authoring::build(parsed)?;
        let now = SystemClock.now_ms();
        let automation = lotus_automation::Automation {
            id: format!("dry-run-{build_id}"),
            name: new.name,
            trigger: new.trigger,
            action: new.action,
            outputs: new.outputs,
            enabled: false,
            created_at_ms: now,
        };
        let ctx = lotus_automation::ActionContext {
            automation,
            run_id: uuid::Uuid::new_v4().to_string(),
            payload: serde_json::json!({ "dry_run": true, "scheduled_at_ms": now }),
        };
        let action = Arc::clone(&self.trial_action);
        let task = tokio::spawn(async move {
            use lotus_automation::ActionKind;
            action.execute(ctx).await
        });
        self.build_trials.lock().unwrap_or_else(|e| e.into_inner()).insert(build_id.to_string(), task.abort_handle());
        let started = std::time::Instant::now();
        let result = task.await;
        self.build_trials.lock().unwrap_or_else(|e| e.into_inner()).remove(build_id);
        let result = result.map_err(|_| "the dry run was stopped".to_string())?;
        Ok(trial_of(result, started.elapsed().as_secs()))
    }

    /// Saves the build's automation — on, or kept off — and ends the build.
    pub async fn build_finish(&self, build_id: &str, turn_on: bool) -> Result<AutomationView, String> {
        let build = self.builds_lock().get(build_id).cloned().ok_or("this build is gone; start again")?;
        let proposal = build.proposal.clone().ok_or("nothing to save yet: answer the agent first")?;
        let proposal = with_name(proposal, build.name.as_deref());
        // A new Google Sheet is made only now, on save, never for a preview.
        let proposal = crate::mcp_automation::google_ready(self, proposal).await?;
        let proposal = lotus_automation::authoring::parse_proposal(proposal)?;
        let created = self.propose(proposal)?;
        let saved = if turn_on { self.set_enabled(&created.id, true)? } else { created };
        self.build_cancel(build_id);
        Ok(saved)
    }

    /// Drops a build and stops its agent; nothing was saved.
    pub fn build_cancel(&self, build_id: &str) {
        self.builds_lock().remove(build_id);
        self.build_agents_lock().remove(build_id);
        if let Some(trial) = self.build_trials.lock().unwrap_or_else(|e| e.into_inner()).remove(build_id) {
            trial.abort();
        }
    }

    fn build_agents_lock(
        &self,
    ) -> std::sync::MutexGuard<'_, std::collections::HashMap<String, Arc<tokio::sync::Mutex<lotus_automation::agent::StreamAgent>>>> {
        self.build_agents.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn builds_lock(&self) -> std::sync::MutexGuard<'_, std::collections::HashMap<String, Build>> {
        self.builds.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// One turn of the build's agent. Its first turn (a new process: the build's first, or after the
    /// last one died) carries the guide, the options and everything said so far; later turns carry
    /// only `message` and why the last proposal was refused. A failed turn stops the process, so the
    /// next one starts fresh with the whole conversation.
    async fn build_turn(&self, build_id: &str, build: &Build, message: Option<&str>) -> Result<lotus_automation::builder::BuildReply, String> {
        use lotus_automation::builder;
        let existing = self.build_agents_lock().get(build_id).cloned();
        let (agent, prompt) = match existing {
            Some(agent) => (agent, builder::follow_prompt(message, build.problem.as_deref(), &build.edits)),
            None => {
                let preset = builder_preset().ok_or("no Claude agent preset can run headless; add one in Settings › Agents")?;
                let started = self.builder_runner.start_stream(&preset, &builder::reply_schema())?;
                let agent = Arc::new(tokio::sync::Mutex::new(started));
                self.build_agents_lock().insert(build_id.to_string(), agent.clone());
                let options = self.authoring_options().await;
                let prompt = builder::turn_prompt(crate::mcp_automation::SKILL, &options, &build.messages, build.proposal.as_ref(), build.problem.as_deref());
                (agent, prompt)
            }
        };
        let reply = agent.lock().await.turn(&prompt).await;
        match reply {
            Ok(reply) => builder::parse_reply(&reply),
            Err(e) => {
                self.build_agents_lock().remove(build_id);
                Err(e)
            }
        }
    }

    /// The automation a proposal would save, without saving it.
    fn preview_proposal(&self, proposal: &serde_json::Value, name: Option<&str>) -> Result<AutomationView, String> {
        let proposal = lotus_automation::authoring::parse_proposal(with_name(proposal.clone(), name))?;
        self.check_project(&proposal)?;
        let new = lotus_automation::authoring::build(proposal)?;
        let draft = lotus_automation::Automation {
            id: "draft".into(),
            name: new.name,
            trigger: new.trigger,
            action: new.action,
            outputs: new.outputs,
            enabled: false,
            created_at_ms: SystemClock.now_ms(),
        };
        Ok(AutomationView::at(&draft, SystemClock.now_ms()))
    }

    fn build_view(&self, build_id: &str, build: &Build) -> BuildView {
        let preview = build.proposal.as_ref().and_then(|p| self.preview_proposal(p, build.name.as_deref()).ok());
        let checks = build.proposal.as_ref().map(|p| self.build_checks(p)).unwrap_or_default();
        let form = build.proposal.as_ref().map(|p| p["form"].clone());
        BuildView {
            id: build_id.to_string(),
            messages: build.messages.clone(),
            preview,
            problem: build.problem.clone(),
            ready: build.ready,
            checks,
            form,
            trial: build.trial.clone(),
            trying: build.trying,
        }
    }

    /// Whether what the automation needs is there: its agent, its GitHub account, Slack, Google.
    fn build_checks(&self, proposal: &serde_json::Value) -> Vec<BuildCheck> {
        let form = &proposal["form"];
        let text = |v: &serde_json::Value| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        let mut checks = Vec::new();
        if let Some(reference) = text(&form["presetId"]) {
            let id = reference.split('?').next().unwrap_or_default().to_string();
            let preset = list_presets().into_iter().find(|p| p.id == id);
            checks.push(match preset {
                Some(p) if p.supported => BuildCheck { label: "Agent".into(), ok: true, detail: p.name },
                Some(p) => BuildCheck { label: "Agent".into(), ok: false, detail: p.problem.unwrap_or_else(|| format!("{} cannot run headless", p.name)) },
                None => BuildCheck { label: "Agent".into(), ok: false, detail: format!("no agent preset {id:?}") },
            });
        }
        if let Some(account) = text(&form["account"]) {
            let known = list_gh_accounts().iter().any(|a| a.login == account);
            checks.push(BuildCheck {
                label: "GitHub account".into(),
                ok: known,
                detail: if known { account } else { format!("{account} is not signed in to gh") },
            });
        }
        let wants_slack = !proposal["slack"].is_null() || form["dmSelf"].as_bool() == Some(true) || text(&form["slackChannel"]).is_some();
        if wants_slack {
            let state = self.slack.status().state;
            let ok = state == "connected" || state == "standby";
            checks.push(BuildCheck { label: "Slack".into(), ok, detail: if ok { "connected".into() } else { "connect Slack in Connectors first".into() } });
        }
        if !form["googleSheet"].is_null() || !form["googleDrive"].is_null() {
            let google = self.google.status();
            let ok = google.state == "connected";
            checks.push(BuildCheck {
                label: "Google".into(),
                ok,
                detail: if ok { google.email.unwrap_or_else(|| "connected".into()) } else { "connect Google in Connectors first".into() },
            });
        }
        checks
    }
}

/// The preset a build's agent runs as: the first Claude preset that can run headless.
fn builder_preset() -> Option<String> {
    list_presets().into_iter().find(|p| p.supported && p.agent.split_whitespace().next() == Some("claude")).or_else(|| list_presets().into_iter().find(|p| p.supported)).map(|p| p.id)
}

/// The proposal with `name` in its form when the form has none.
/// A dry run's outcome, said for the builder: what the run would have delivered, or why not.
fn trial_of(result: lotus_automation::ActionResult, secs: u64) -> BuildTrial {
    use lotus_automation::ActionResult as R;
    let (ok, summary, text) = match result {
        R::Drafted { content, .. } => (
            true,
            format!("Ran once in {secs} s; nothing was sent. This is what it would deliver:"),
            content["text"].as_str().map(str::to_string),
        ),
        R::NothingToReport { reason } => (true, format!("Ran once in {secs} s: nothing to report this time ({reason})."), None),
        R::Asked { question, .. } => (true, format!("Ran once in {secs} s and stopped to ask you: {question}"), None),
        R::Succeeded { detail } => (true, detail.unwrap_or_else(|| format!("Ran once in {secs} s.")), None),
        R::Skipped { reason } => (false, format!("It did not run: {reason}"), None),
        R::Failed { error } | R::FailedFinal { error } => (false, format!("It failed: {error}"), None),
    };
    BuildTrial { ok, summary, text, lines: vec![] }
}

fn with_name(mut proposal: serde_json::Value, name: Option<&str>) -> serde_json::Value {
    if let (Some(name), Some(form)) = (name, proposal.get_mut("form").and_then(|f| f.as_object_mut())) {
        let empty = form.get("name").and_then(|n| n.as_str()).is_none_or(|n| n.trim().is_empty());
        if empty {
            form.insert("name".into(), serde_json::Value::String(name.to_string()));
        }
    }
    proposal
}

#[cfg(test)]
mod build_tests {
    use super::{trial_of, with_name};
    use lotus_automation::ActionResult;

    #[test]
    fn a_dry_run_says_what_the_run_would_have_done() {
        let ran = trial_of(ActionResult::Drafted { subject: "x".into(), content: json!({ "text": "3 PRs wait." }), detail: String::new(), delivered: false }, 42);
        assert!(ran.ok && ran.summary.contains("42 s") && ran.summary.contains("nothing was sent"));
        assert_eq!(ran.text.as_deref(), Some("3 PRs wait."));
        let quiet = trial_of(ActionResult::NothingToReport { reason: "no PRs".into() }, 5);
        assert!(quiet.ok && quiet.summary.contains("no PRs") && quiet.text.is_none());
        let failed = trial_of(ActionResult::Failed { error: "login expired".into() }, 1);
        assert!(!failed.ok && failed.summary.contains("login expired"));
    }

    use serde_json::json;

    #[test]
    fn a_build_names_its_automation_only_when_the_form_has_no_name() {
        let named = with_name(json!({ "kind": "agent_prompt", "form": { "name": "Mine" } }), Some("Agent's"));
        assert_eq!(named["form"]["name"], "Mine");
        let blank = with_name(json!({ "kind": "agent_prompt", "form": { "name": " " } }), Some("Agent's"));
        assert_eq!(blank["form"]["name"], "Agent's");
        let none = with_name(json!({ "kind": "agent_prompt", "form": {} }), None);
        assert!(none["form"].get("name").is_none());
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum RunNowView {
    #[serde(rename_all = "camelCase")]
    Started { run_id: String },
    /// This commit was already reviewed; `run_id` is that run.
    #[serde(rename_all = "camelCase")]
    Duplicate { run_id: String },
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewRoomView {
    pub history: Vec<DraftView>,
    pub feedback: Vec<serde_json::Value>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum SendView {
    #[serde(rename_all = "camelCase")]
    Sent {
        url: String,
        /// `replied`, or why the Slack thread reply did not happen. Absent when not asked for.
        slack_reply: Option<String>,
    },
    /// Nothing was sent: the PR moved past the reviewed commit.
    Stale { reviewed: String, current: String },
    /// Nothing was sent: the reviewer pressed Undo while it was held.
    Undone,
}

/// A delegation preset as the automation form lists it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresetView {
    pub id: String,
    pub name: String,
    pub agent: String,
    /// Whether it can run headless for an automation (claude / ccs).
    pub supported: bool,
    /// Why it cannot run, in the user's terms (e.g. its account is gone).
    pub problem: Option<String>,
    /// The `--model` / `--effort` / account the preset itself sets, for the picker's defaults.
    pub model: Option<String>,
    pub effort: Option<String>,
    pub account: Option<String>,
}

pub fn list_presets() -> Vec<PresetView> {
    read_presets()
        .into_iter()
        .map(|(id, name, raw, account)| {
            let flag = |name: &str| flag_value(&raw.args, name);
            let (model, effort) = (flag("--model"), flag("--effort"));
            let preset = on_claude_account(raw, account.clone(), crate::accounts::find, crate::usage::chosen_account);
            let problem = build_agent_command(&preset, &serde_json::json!({})).err().map(|e| e.to_string());
            PresetView { id, name, agent: preset.agent, supported: problem.is_none(), problem, model, effort, account }
        })
        .collect()
}

/// The value of `--flag v` or `--flag=v` in a preset's args.
fn flag_value(args: &str, flag: &str) -> Option<String> {
    let mut tokens = args.split_whitespace();
    while let Some(token) = tokens.next() {
        if token == flag {
            return tokens.next().map(String::from);
        }
        if let Some(v) = token.strip_prefix(flag).and_then(|rest| rest.strip_prefix('=')) {
            return Some(v.to_string());
        }
    }
    None
}

/// Delegation presets live in Claude settings (`delegation.presets[]`, see
/// `src/modules/tasks/services/delegation-preset.ts`). Read on every lookup so
/// an edited preset applies to the next run without a restart. The id may carry the
/// automation's model, effort and account on top (`agent::parse_agent_ref`).
/// Sealed one-shot calls (no tools, no MCP) on the cheap model, as the Slack intake does.
/// The morning summary's writer: plain `claude` on the cheap model, on the account chosen in Lotus.
/// Not a delegation preset: none is named "claude" (live 2026-12-09, every brief fell back to the
/// plain lead with "no preset").
fn cheap_runner() -> CliAgentRunner {
    let presets: PresetLookup =
        Arc::new(|_: &str| Some(brief_writer_preset(crate::accounts::find, crate::usage::chosen_account)));
    CliAgentRunner::new(presets, crate::shell_env::login_env_without_unset())
}

fn brief_writer_preset(
    find: impl Fn(&str) -> Option<crate::accounts::Account>,
    chosen: impl FnOnce() -> Option<crate::accounts::Account>,
) -> Preset {
    let args = lotus_automation::agent::set_flag("", "--model", lotus_graph_run::factory::CHEAP_MODEL);
    on_claude_account(Preset { agent: "claude".into(), args, ..Default::default() }, None, find, chosen)
}

pub(crate) fn delegation_presets() -> PresetLookup {
    Arc::new(|reference: &str| {
        resolve_agent_ref(reference, read_presets(), crate::accounts::find, crate::usage::chosen_account)
    })
}

fn resolve_agent_ref(
    reference: &str,
    presets: Vec<(String, String, Preset, Option<String>)>,
    find: impl Fn(&str) -> Option<crate::accounts::Account>,
    chosen: impl FnOnce() -> Option<crate::accounts::Account>,
) -> Option<Preset> {
    let (id, choice) = match lotus_automation::agent::parse_agent_ref(reference) {
        Ok(parsed) => parsed,
        // A hand-edited ref that does not parse refuses the run with the reason, never runs a guess.
        Err(e) => return Some(Preset { agent: "claude".into(), unavailable: Some(e), ..Default::default() }),
    };
    let (_, _, mut preset, account) = presets.into_iter().find(|(pid, ..)| pid == id)?;
    if let Some(model) = &choice.model {
        preset.args = lotus_automation::agent::set_flag(&preset.args, "--model", model);
    }
    if let Some(effort) = &choice.effort {
        preset.args = lotus_automation::agent::set_flag(&preset.args, "--effort", effort);
    }
    Some(on_claude_account(preset, choice.account.or(account), find, chosen))
}

/// Raw presets as saved: id, name, preset, and its own account (not yet applied).
fn read_presets() -> Vec<(String, String, Preset, Option<String>)> {
    let Ok(text) = std::fs::read_to_string(paths::claude_dir().join("settings.json")) else {
        return vec![];
    };
    let Ok(settings) = serde_json::from_str::<serde_json::Value>(&text) else {
        return vec![];
    };
    settings["delegation"]["presets"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|p| {
                    let id = p["id"].as_str()?.trim().to_string();
                    let name = p["name"].as_str()?.trim().to_string();
                    let agent = p["agent"].as_str()?.trim().to_string();
                    let args = p["args"].as_str().unwrap_or_default().trim().to_string();
                    let account = p["account"].as_str().map(str::trim).filter(|a| !a.is_empty()).map(String::from);
                    let preset = Preset { agent, args, ..Default::default() };
                    (!id.is_empty() && !preset.agent.is_empty()).then_some((id, name, preset, account))
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Runs a Claude preset on a Lotus account, as a pane would (portable-accounts issues/07, 08):
/// `ccs <name>` becomes `claude` on account `<name>`, so a preset saved before ccs was removed
/// keeps working; then the preset's own account, else the one chosen in Lotus. An account that
/// is gone refuses the run: running on another login would bill the wrong one.
fn on_claude_account(
    mut preset: Preset,
    account: Option<String>,
    find: impl Fn(&str) -> Option<crate::accounts::Account>,
    chosen: impl FnOnce() -> Option<crate::accounts::Account>,
) -> Preset {
    let argv = preset.agent.split_whitespace().map(String::from).collect();
    let (argv, account) = crate::pty::legacy_ccs(argv, account, |id| find(id).is_some());
    preset.agent = argv.join(" ");
    if argv.first().map(String::as_str) != Some("claude") {
        return preset;
    }
    let target = match account {
        Some(id) => match find(&id) {
            Some(found) => Some(found),
            None => {
                preset.unavailable =
                    Some(format!("the Claude account {id:?} is not on this machine; pick another account for this agent"));
                return preset;
            }
        },
        None => chosen(),
    };
    match target {
        Some(a) if crate::accounts::is_default(&a.dir) => preset.unset.push("CLAUDE_CONFIG_DIR".into()),
        Some(a) => preset.env.push(("CLAUDE_CONFIG_DIR".into(), a.dir.to_string_lossy().into_owned())),
        // Nothing chosen: the login shell's own setting stands, as in a terminal.
        None => {}
    }
    preset
}

/// The user's MCP servers from `~/.claude.json`, as `mcp__<server>` allow
/// entries for a review's `mcpTools`. Lotus's own server is left out: a run
/// reaches it only to submit, which Lotus allows by itself.
pub fn list_mcp_servers() -> Vec<String> {
    let config = crate::mcp_config::mcp_config_path()
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .unwrap_or_default();
    mcp_server_allow_entries(&config)
}

fn mcp_server_allow_entries(config: &serde_json::Value) -> Vec<String> {
    let mut names: Vec<String> = config["mcpServers"]
        .as_object()
        .into_iter()
        .flat_map(|servers| servers.keys())
        .filter(|name| !matches!(name.as_str(), "lotus" | "lotus-dev"))
        .map(|name| format!("mcp__{name}"))
        .filter(|entry| lotus_automation::agent::check_mcp_tool(entry).is_ok())
        .collect();
    names.sort();
    names
}

/// The github.com accounts gh is logged into, read from its `hosts.yml`
/// (no network, no token). Location follows gh: `$GH_CONFIG_DIR`, else
/// `$XDG_CONFIG_HOME/gh`, else `~/.config/gh`, as seen by the login shell.
pub fn list_gh_accounts() -> Vec<GhAccount> {
    let env = shell_env::user_login_env();
    let dir = env
        .get("GH_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| env.get("XDG_CONFIG_HOME").map(|x| PathBuf::from(x).join("gh")))
        .unwrap_or_else(|| paths::home_dir().join(".config").join("gh"));
    std::fs::read_to_string(dir.join("hosts.yml")).map(|text| parse_gh_hosts(&text)).unwrap_or_default()
}

/// The largest transcript the conversation view reads.
const MAX_TRANSCRIPT_BYTES: u64 = 32 * 1024 * 1024;

/// A run's conversation, as the thread shows it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunConversationView {
    /// The newest run in the conversation: the one a message follows up.
    pub run_id: String,
    /// A run in it is still working; its messages so far are shown.
    pub running: bool,
    pub can_reply: bool,
    /// Why the user cannot write to it, in words they can act on.
    pub why_not: Option<String>,
    pub entries: Vec<lotus_automation::chat::ChatEntry>,
}

/// The GitHub repository (`owner/name`) a folder is a checkout of, from its
/// `origin` remote; `None` when it is not a git checkout of a github.com repo.
/// Lets a PR review's pane open in the workspace that holds that repo.
pub fn folder_repo(cwd: &str) -> Option<String> {
    let out = std::process::Command::new("git")
        .no_window()
        .args(["-C", cwd, "remote", "get-url", "origin"])
        .envs(shell_env::user_login_env().iter())
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    pr_review::repo_from_remote_url(&String::from_utf8_lossy(&out.stdout))
}

/// A workspace as the frontend knows it, for [`find_checkout`].
#[derive(Debug, Clone, serde::Deserialize)]
pub struct WorkspaceFolder {
    pub id: String,
    pub cwd: String,
    /// The name the rail shows; only for `options`.
    #[serde(default)]
    pub name: Option<String>,
}

/// The IANA name of this machine's time zone, e.g. `Asia/Jakarta`; `UTC` when unknown.
fn system_timezone() -> String {
    iana_time_zone::get_timezone()
        .ok()
        .filter(|tz| lotus_automation::schedule::Schedule::parse("0 9 * * *", tz).is_ok()).unwrap_or_else(|| "UTC".into())
}

/// The local projects an agent may put an automation in (`form.workspaceId`).
fn projects_option(workspaces: &[WorkspaceFolder]) -> serde_json::Value {
    let projects: Vec<serde_json::Value> = workspaces
        .iter()
        .map(|w| {
            let name = w.name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| {
                std::path::Path::new(&w.cwd).file_name().map_or_else(|| w.cwd.clone(), |n| n.to_string_lossy().into_owned())
            });
            serde_json::json!({ "id": w.id, "name": name, "folder": w.cwd })
        })
        .collect();
    serde_json::json!({
        "list": projects,
        "note": "Values for form.workspaceId: runs then work in that project's folder (openPane: true shows each run \
                 in a pane there). Leave it out when the user names no project. Empty while no Lotus window is open.",
    })
}

/// GitHub repositories of the rail's projects (`owner/name`, from each folder's `origin`), so an
/// agent offers repos the user works in rather than asking them to type one.
async fn repos_option(workspaces: &[WorkspaceFolder]) -> serde_json::Value {
    let folders: Vec<String> = workspaces.iter().map(|w| w.cwd.clone()).collect();
    let found = tokio::task::spawn_blocking(move || {
        folders.iter().map(|f| crate::git_graph::github_repo(std::path::Path::new(f))).collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    repos_list(workspaces, found)
}

fn repos_list(workspaces: &[WorkspaceFolder], found: Vec<Option<String>>) -> serde_json::Value {
    let mut seen = std::collections::HashSet::new();
    let list: Vec<serde_json::Value> = workspaces
        .iter()
        .zip(found)
        .filter_map(|(w, repo)| repo.map(|r| (w, r)))
        .filter(|(_, r)| seen.insert(r.clone()))
        .map(|(w, r)| serde_json::json!({ "repo": r, "projectId": w.id }))
        .collect();
    serde_json::json!({
        "list": list,
        "note": "owner/name of the GitHub repositories the user's Lotus projects are clones of. Offer these for \
                 pr_review repos (and owner/* for a whole org) before asking the user to type one; any other \
                 owner/name the user gives is fine too.",
    })
}

/// Said plainly when Slack is not connected, so the agent tells the user before
/// saving an automation that depends on it; `None` when connected.
fn slack_warning(state: &str) -> Option<String> {
    let why = match state {
        "connected" => return None,
        "not_set_up" => "Slack is not connected to Lotus",
        "connecting" | "retrying" => "Slack is still connecting",
        _ => "Slack is disconnected",
    };
    Some(format!(
        "{why}, so there are no channel or user group ids here. A pr_review Slack trigger, dmSelf and slackChannel \
         will not work until the user connects Slack in Automation → Connectors. Tell the user before saving one."
    ))
}

/// [`lotus_automation::checkout::find_checkout`] on this machine: `origin`
/// read with git, subfolders from the file system. `namesake` also accepts the
/// one checkout of a same-named repo under another owner
/// ([`lotus_automation::checkout::find_checkout_or_namesake`]): for opening an
/// agent on an issue only, never for anything that pushes.
pub fn find_checkout(
    repo: &str,
    workspaces: Vec<WorkspaceFolder>,
    preferred: Option<&str>,
    namesake: bool,
) -> Option<lotus_automation::checkout::Found> {
    use lotus_automation::checkout::{find_checkout_or_namesake, git_subfolders, Candidate};
    let candidates: Vec<Candidate> =
        workspaces.into_iter().map(|w| Candidate { workspace_id: w.id, cwd: PathBuf::from(w.cwd) }).collect();
    let find = if namesake { find_checkout_or_namesake } else { lotus_automation::checkout::find_checkout };
    find(
        repo,
        &candidates,
        preferred,
        &|folder| folder_repo(&folder.to_string_lossy()),
        &|folder| git_subfolders(folder),
    )
}

/// The local workspaces the frontend last reported (it owns the rail).
#[derive(Default)]
pub struct KnownWorkspaces(std::sync::Mutex<Vec<WorkspaceFolder>>);

impl KnownWorkspaces {
    fn all(&self) -> Vec<WorkspaceFolder> {
        self.0.lock().unwrap_or_else(|p| p.into_inner()).clone()
    }
}

impl lotus_automation::workspaces::Workspaces for KnownWorkspaces {
    fn folder(&self, workspace_id: &str) -> Option<PathBuf> {
        self.all().into_iter().find(|w| w.id == workspace_id).map(|w| PathBuf::from(w.cwd))
    }

    fn checkout(&self, repo: &str, preferred: Option<&str>) -> Option<lotus_automation::checkout::Found> {
        find_checkout(repo, self.all(), preferred, false)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_morning_brief_writer_is_plain_claude_on_the_cheap_model() {
        let preset = super::brief_writer_preset(|_| None, || None);
        assert_eq!(preset.agent, "claude");
        assert_eq!(preset.args, format!("--model {}", lotus_graph_run::factory::CHEAP_MODEL));
        assert!(preset.unavailable.is_none());
    }

    use super::WorkspaceFolder;

    mod claude_account {
        use super::super::{on_claude_account, resolve_agent_ref, Preset};
        use crate::accounts::{Account, Source};

        fn account(id: &str, dir: std::path::PathBuf) -> Account {
            Account { id: id.into(), source: Source::Ccs, config_file: dir.join(".claude.json"), dir }
        }
        fn acme() -> Account {
            account("acme", "/u/.ccs/instances/acme".into())
        }
        fn find(id: &str) -> Option<Account> {
            (id == "acme").then(acme)
        }
        fn preset(agent: &str) -> Preset {
            Preset { agent: agent.into(), args: "--effort medium".into(), ..Default::default() }
        }
        fn dir_env(p: &Preset) -> Vec<(String, String)> {
            p.env.clone()
        }

        #[test]
        fn an_automations_choice_goes_on_top_of_its_preset() {
            let saved = || vec![("p".to_string(), "Foreman".to_string(), preset("claude"), Some("gone".to_string()))];
            let p = resolve_agent_ref("p?model=opus&effort=high&account=acme", saved(), find, || None).unwrap();
            assert_eq!(p.args, "--model opus --effort high");
            assert_eq!(dir_env(&p)[0].1, "/u/.ccs/instances/acme");
            // Without a choice the preset's own (missing) account refuses the run.
            assert!(resolve_agent_ref("p", saved(), find, || None).unwrap().unavailable.is_some());
            assert!(resolve_agent_ref("x?model=opus", saved(), find, || None).is_none());
            assert!(resolve_agent_ref("p?model=a;rm", saved(), find, || None).unwrap().unavailable.is_some());
        }

        #[test]
        fn a_ccs_preset_runs_claude_on_that_account() {
            let p = on_claude_account(preset("ccs acme"), None, find, || None);
            assert_eq!(p.agent, "claude");
            assert_eq!(dir_env(&p), [("CLAUDE_CONFIG_DIR".to_string(), "/u/.ccs/instances/acme".to_string())]);
            assert_eq!(p.unavailable, None);
        }

        #[test]
        fn a_plain_claude_preset_runs_on_the_chosen_account() {
            let p = on_claude_account(preset("claude"), None, find, || Some(acme()));
            assert_eq!(dir_env(&p)[0].1, "/u/.ccs/instances/acme");
        }

        #[test]
        fn the_presets_own_account_wins_over_the_chosen_one() {
            let chosen = || Some(account("other", "/u/other".into()));
            let p = on_claude_account(preset("claude"), Some("acme".into()), find, chosen);
            assert_eq!(dir_env(&p)[0].1, "/u/.ccs/instances/acme");
        }

        #[test]
        fn the_default_account_clears_the_variable() {
            let p = on_claude_account(preset("claude"), None, find, || Some(account("default", crate::paths::claude_dir())));
            assert!(p.env.is_empty());
            assert_eq!(p.unset, ["CLAUDE_CONFIG_DIR"]);
        }

        #[test]
        fn a_missing_account_refuses_instead_of_billing_another() {
            let p = on_claude_account(preset("claude"), Some("gone".into()), find, || Some(acme()));
            assert!(p.unavailable.unwrap().contains("gone"));
            assert!(p.env.is_empty());
        }

        #[test]
        fn other_agents_are_left_alone() {
            let p = on_claude_account(preset("codex"), None, find, || Some(acme()));
            assert_eq!(p, preset("codex"));
            // A ccs API profile is no account: it stays ccs.
            assert_eq!(on_claude_account(preset("ccs glm"), None, find, || None).agent, "ccs glm");
        }
    }

    #[test]
    fn the_system_time_zone_is_one_a_schedule_accepts() {
        let tz = super::system_timezone();
        assert!(lotus_automation::schedule::Schedule::parse("0 9 * * *", &tz).is_ok(), "{tz}");
    }

    #[test]
    fn projects_carry_the_rail_name_or_else_the_folder_name() {
        let ws = |id: &str, cwd: &str, name: Option<&str>| WorkspaceFolder { id: id.into(), cwd: cwd.into(), name: name.map(Into::into) };
        let options = super::projects_option(&[
            ws("ws-1", "/Users/a/workspace/orbit-vault", Some("Notes")),
            ws("ws-2", "/Users/a/workspace/acme-api", None),
        ]);
        assert_eq!(
            options["list"],
            serde_json::json!([
                { "id": "ws-1", "name": "Notes", "folder": "/Users/a/workspace/orbit-vault" },
                { "id": "ws-2", "name": "acme-api", "folder": "/Users/a/workspace/acme-api" },
            ])
        );
        assert!(options["note"].as_str().unwrap().contains("workspaceId"));
    }

    #[test]
    fn repos_come_from_the_projects_once_each_and_skip_folders_without_github() {
        let ws = |id: &str| WorkspaceFolder { id: id.into(), cwd: format!("/w/{id}"), name: None };
        let options = super::repos_list(
            &[ws("ws-1"), ws("ws-2"), ws("ws-3"), ws("ws-4")],
            vec![Some("acme/acme-web".into()), None, Some("acme/acme-api".into()), Some("acme/acme-web".into())],
        );
        assert_eq!(
            options["list"],
            serde_json::json!([
                { "repo": "acme/acme-web", "projectId": "ws-1" },
                { "repo": "acme/acme-api", "projectId": "ws-3" },
            ])
        );
        assert!(options["note"].as_str().unwrap().contains("pr_review repos"));
    }

    #[test]
    fn slack_that_is_not_connected_comes_with_a_warning_naming_where_to_fix_it() {
        assert_eq!(super::slack_warning("connected"), None);
        for state in ["not_set_up", "connecting", "retrying", "stopped"] {
            let warning = super::slack_warning(state).unwrap();
            assert!(warning.contains("Connectors") && warning.contains("dmSelf"), "{state}: {warning}");
        }
    }

    #[test]
    fn mcp_servers_become_allow_entries_without_lotus_itself() {
        let config = serde_json::json!({ "mcpServers": {
            "context7": {}, "lotus": {}, "lotus-dev": {}, "lotus-notes": {}, "claude-mem": {}, "bad name": {}
        }});
        assert_eq!(super::mcp_server_allow_entries(&config), ["mcp__claude-mem", "mcp__context7", "mcp__lotus-notes"]);
        assert!(super::mcp_server_allow_entries(&serde_json::json!({})).is_empty());
    }
}
