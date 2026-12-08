//! LotusBot (ADR-0070, GLOSSARY › LotusBot): the user's one assistant, a Claude thread with role
//! `lotusbot`, shared by every workspace and working in its own folder under the Lotus state dir.
//!
//! A thread it delegates to is an ordinary thread with a parent; its lineage (LotusBot, directly or
//! through another of its threads) is read from the parent chain, never from its place in the rail.
//! The bridge gets that lineage at session start ("bot" / "descendant"), and the concurrency cap
//! (ADR-0070 §14) counts the threads under it.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::store::ThreadRecord;
use super::ChatRuntime;

pub const ROLE: &str = "lotusbot";
/// What the rail and the header call it until the Soul names it (#383).
pub const DEFAULT_NAME: &str = "LotusBot";
/// Threads under LotusBot that may run at once (ADR-0070 §14); Settings › LotusBot changes it.
pub const DEFAULT_MAX_RUNNING: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// LotusBot's own thread.
    Bot,
    /// A thread LotusBot started, directly or through another of its threads.
    Descendant,
}

impl Kind {
    /// The bridge's `lotusbot` start param.
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Bot => "bot",
            Kind::Descendant => "descendant",
        }
    }
}

/// A delegation waiting for a free slot in LotusBot's tree. Also kept in the chat's own row
/// (`queued_message`), so a restart loads it again instead of leaving the chat without a message.
#[derive(Debug, Clone, PartialEq)]
pub(super) struct Queued {
    pub child_id: String,
    pub text: String,
    pub client_request_id: String,
}

impl Queued {
    fn to_row(&self, at: i64) -> Value {
        json!({ "text": self.text, "clientRequestId": self.client_request_id, "queuedAt": at })
    }

    fn from_row(child_id: String, row: &Value) -> Option<Self> {
        Some(Self { child_id, text: row["text"].as_str()?.to_string(), client_request_id: row["clientRequestId"].as_str()?.to_string() })
    }
}

/// The waiting delegations a previous run left in the store, oldest first.
pub(super) fn load_queue(store: &super::store::Store) -> Vec<Queued> {
    store
        .queued_messages()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(id, row)| Queued::from_row(id, &row))
        .collect()
}

/// LotusBot's working folder: Soul, User Profile and Memory live here too (#383, #386).
pub fn folder() -> PathBuf {
    crate::paths::lotus_state_dir().join("lotusbot")
}

/// Whether `id` is LotusBot or under it, and LotusBot's id. `threads` is every thread as
/// (id, parent, role). The walk is capped, so a parent cycle cannot hang it.
pub(super) fn lineage(threads: &[(String, Option<String>, Option<String>)], id: &str) -> Option<(Kind, String)> {
    let find = |id: &str| threads.iter().find(|(i, ..)| i == id);
    let mut at = find(id)?;
    for hop in 0..16 {
        if at.2.as_deref() == Some(ROLE) {
            return Some((if hop == 0 { Kind::Bot } else { Kind::Descendant }, at.0.clone()));
        }
        at = find(at.1.as_deref()?)?;
    }
    None
}

/// The folder a delegated thread works in. LotusBot must name the project (its own folder is never
/// one). Any other chat's child works where that chat does: only LotusBot works across projects.
pub(super) fn delegation_cwd(parent_cwd: &str, parent: Option<Kind>, requested: Option<&str>) -> Result<String, String> {
    match requested.map(str::trim).filter(|c| !c.is_empty()) {
        Some(cwd) if !Path::new(cwd).is_dir() => Err(format!("{cwd} is not a folder")),
        Some(cwd) if parent == Some(Kind::Bot) && Path::new(cwd) == Path::new(parent_cwd) => {
            Err("that is LotusBot's own folder: pass the project's folder as cwd".into())
        }
        Some(cwd) if parent == Some(Kind::Bot) || Path::new(cwd) == Path::new(parent_cwd) => Ok(cwd.to_string()),
        Some(_) => Err("only LotusBot passes cwd: your delegated chat works in your own folder, so leave cwd out".into()),
        None if parent == Some(Kind::Bot) => Err("LotusBot delegates into a project: pass cwd, the project's absolute path".into()),
        None => Ok(parent_cwd.to_string()),
    }
}

/// How many threads under LotusBot `root` run now: a turn running or waiting on the user, or a first
/// message sent whose turn has not started yet (`starting`). An archived thread waiting on the user is
/// left out: nobody sees it to answer, so it would hold the slot forever. One still working counts.
pub(super) fn running_under(threads: &[ThreadRecord], root: &str, starting: &HashSet<String>) -> usize {
    let links: Vec<(String, Option<String>)> = threads.iter().map(|t| (t.id.clone(), t.parent_id.clone())).collect();
    let below: HashSet<String> = super::delegate::descendants(&links, root).into_iter().collect();
    threads
        .iter()
        .filter(|t| below.contains(&t.id))
        .filter(|t| !(t.archived && t.status == Some("waiting")))
        .filter(|t| t.status.is_some() || starting.contains(&t.id))
        .count()
}

/// True when saving `new` over `old` raises Settings › LotusBot's cap: queued delegations may start now.
pub fn cap_raised(old: &Value, new: &Value) -> bool {
    max_running(new) > max_running(old)
}

/// Settings › LotusBot's cap (`lotusbot.maxRunning`), at least 1.
pub(super) fn max_running(settings: &Value) -> usize {
    settings
        .pointer("/lotusbot/maxRunning")
        .and_then(Value::as_u64)
        .map_or(DEFAULT_MAX_RUNNING, |n| (n as usize).max(1))
}

fn setting(settings: &Value, key: &str) -> Option<String> {
    settings.pointer(key).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

/// The model and effort Settings › LotusBot picked, when they differ from what the thread runs on.
/// No model picked means Claude's own default (`"default"`), so picking it again switches back.
pub(super) fn model_change(record: &ThreadRecord, settings: &Value) -> Option<(String, Option<String>)> {
    let effort = setting(settings, "/lotusbot/effort");
    let model = match setting(settings, "/lotusbot/model") {
        Some(model) => model,
        None if record.model.as_deref().is_some_and(|m| m != "default") => "default".to_string(),
        None => return None,
    };
    let same = record.model.as_deref() == Some(model.as_str()) && (effort.is_none() || record.effort == effort);
    (!same).then_some((model, effort))
}

impl ChatRuntime {
    /// Opens LotusBot: the one active thread with role `lotusbot`, made the first time.
    pub fn open_lotusbot(&self) -> Result<ThreadRecord, String> {
        let bot = self.open_lotusbot_in(&folder(), &crate::settings::get_settings())?;
        // A first open adds a row to every rail (desktop and Pocket).
        self.rail_changed();
        Ok(bot)
    }

    pub(super) fn open_lotusbot_in(&self, dir: &Path, settings: &Value) -> Result<ThreadRecord, String> {
        // Two quick opens (the shortcut and a click) must not make two.
        let _one = self.inner.lotusbot_open.lock();
        if let Some(bot) = self.list_threads()?.into_iter().find(|t| t.role.as_deref() == Some(ROLE) && !t.archived) {
            return Ok(bot);
        }
        std::fs::create_dir_all(dir).map_err(|e| format!("could not make LotusBot's folder {}: {e}", dir.display()))?;
        let cwd = dir.to_string_lossy().into_owned();
        // Allow everything by default (decided 2026-12-07): asking before every action was too much
        // effort. No Bash and writes only in its folder still hold: a PreToolUse hook enforces them.
        let record = self.create_thread(
            &cwd,
            setting(settings, "/lotusbot/model"),
            Some("bypassPermissions".into()),
            Some("claude".into()),
            setting(settings, "/lotusbot/effort"),
            None,
            None,
        )?;
        let mut core = self.inner.core.lock();
        let store = core.store()?;
        store.set_role(&record.id, ROLE)?;
        // The Soul's name, so a LotusBot made again after a delete keeps the name the user gave it (#383).
        let name = super::soul::read(dir).name;
        store.rename(&record.id, &name)?;
        // Named now, so the frontend never gives it a Name Pool handle ("Rei") it would introduce itself by.
        store.set_agent_name(&record.id, &name)?;
        store.set_pinned(&record.id, Some(super::now_ms()))?;
        store.thread(&record.id)?.ok_or_else(|| "LotusBot's thread vanished".into())
    }

    /// Whether `thread_id` is LotusBot or under it, and LotusBot's id.
    pub(super) fn lotusbot_lineage(&self, thread_id: &str) -> Result<Option<(Kind, String)>, String> {
        let threads = self.inner.core.lock().store()?.list_threads()?;
        let links: Vec<_> = threads.into_iter().map(|t| (t.id, t.parent_id, t.role)).collect();
        Ok(lineage(&links, thread_id))
    }

    /// Sends a delegated chat its first message now, or queues it while `cap` threads under LotusBot
    /// already run. Returns true when it was queued. Only LotusBot's own delegations wait: a thread
    /// under it that delegates is itself running and waiting on that child, so queueing the child
    /// could hold every slot forever. Those still count. A chat outside LotusBot's tree is never queued.
    pub(super) fn admit_or_queue(&self, item: Queued, cap: usize) -> Result<bool, String> {
        let Some((_, root)) = self.lotusbot_lineage(&item.child_id)? else { return Ok(false) };
        let parent = self.inner.core.lock().store()?.thread(&item.child_id)?.and_then(|t| t.parent_id);
        if parent.as_deref() != Some(root.as_str()) {
            self.inner.core.lock().lotusbot_starting.insert(item.child_id);
            return Ok(false);
        }
        let threads = self.list_threads()?;
        let mut core = self.inner.core.lock();
        let others_waiting = core.lotusbot_queue.iter().any(|q| q.child_id != item.child_id);
        if others_waiting || running_under(&threads, &root, &core.lotusbot_starting) >= cap {
            core.store()?.set_queued_message(&item.child_id, Some(&item.to_row(super::now_ms())))?;
            core.lotusbot_queue.push_back(item);
            return Ok(true);
        }
        core.lotusbot_starting.insert(item.child_id);
        Ok(false)
    }

    /// The oldest queued delegation, once a slot is free; it then counts as starting. One whose
    /// chat was deleted, or is no longer under LotusBot, is dropped so it holds up nothing.
    pub(super) fn take_admitted(&self, cap: usize) -> Option<Queued> {
        let root = loop {
            let first = self.inner.core.lock().lotusbot_queue.front()?.child_id.clone();
            match self.lotusbot_lineage(&first).ok().flatten() {
                Some((_, root)) => break root,
                None => {
                    let mut core = self.inner.core.lock();
                    core.lotusbot_queue.retain(|q| q.child_id != first);
                    if let Ok(store) = core.store() {
                        let _ = store.set_queued_message(&first, None);
                    }
                }
            }
        };
        let threads = self.list_threads().ok()?;
        let mut core = self.inner.core.lock();
        if running_under(&threads, &root, &core.lotusbot_starting) >= cap {
            return None;
        }
        let next = core.lotusbot_queue.pop_front()?;
        // Sent from here on: a restart must not send it a second time.
        if let Ok(store) = core.store() {
            let _ = store.set_queued_message(&next.child_id, None);
        }
        core.lotusbot_starting.insert(next.child_id.clone());
        Some(next)
    }

    /// An archived queued delegation leaves the queue, so it does not start by itself; its first
    /// message stays saved. Unarchiving puts it back at the end. Returns true when the queue should drain.
    pub(super) fn lotusbot_archive_changed(&self, thread_id: &str, archived: bool) -> Result<bool, String> {
        let mut core = self.inner.core.lock();
        if archived {
            core.lotusbot_queue.retain(|q| q.child_id != thread_id);
            // It may have been waiting on the user, which frees its slot (`running_under`).
            return Ok(!core.lotusbot_queue.is_empty());
        }
        if core.lotusbot_queue.iter().any(|q| q.child_id == thread_id) {
            return Ok(false);
        }
        let saved = core.store()?.queued_messages()?.into_iter().find(|(id, _)| id == thread_id);
        let Some(item) = saved.and_then(|(id, row)| Queued::from_row(id, &row)) else { return Ok(false) };
        core.lotusbot_queue.push_back(item);
        Ok(true)
    }

    /// Sends a message to a chat now, or queues it while LotusBot's tree is full (ADR-0070 §14): a
    /// delegation's first message, a follow-up (`tell`), or the resume after a quota reset. Returns
    /// true when it was queued. Outside LotusBot's tree it is always sent.
    pub(super) async fn send_or_queue(&self, item: Queued) -> Result<bool, String> {
        let cap = max_running(&crate::settings::get_settings());
        if self.admit_or_queue(item.clone(), cap)? {
            self.rail_changed();
            return Ok(true);
        }
        if let Err(error) = self.send(&item.child_id, &item.text, &item.client_request_id, Vec::new()).await {
            self.inner.core.lock().lotusbot_starting.remove(&item.child_id);
            return Err(error);
        }
        Ok(false)
    }

    pub(super) fn is_queued(&self, thread_id: &str) -> bool {
        self.inner.core.lock().lotusbot_queue.iter().any(|q| q.child_id == thread_id)
    }

    /// Starts every queued delegation there is room for: after a turn ends, and at Lotus start.
    pub fn drain_lotusbot_queue(&self) {
        // Events always arrive on the bridge's tokio task; a unit test feeding them has no runtime.
        let Ok(handle) = tokio::runtime::Handle::try_current() else { return };
        let cap = max_running(&crate::settings::get_settings());
        while let Some(next) = self.take_admitted(cap) {
            let runtime = self.clone();
            handle.spawn(async move {
                if let Err(error) = runtime.send(&next.child_id, &next.text, &next.client_request_id, Vec::new()).await {
                    runtime.inner.core.lock().lotusbot_starting.remove(&next.child_id);
                    eprintln!("[chat-runtime] queued delegation {} could not start: {error}", next.child_id);
                }
                runtime.rail_changed();
            });
        }
    }

    /// Settings › LotusBot's model and effort reach LotusBot on its next turn.
    pub(super) async fn apply_lotusbot_model(&self, thread_id: &str) -> Result<(), String> {
        let record = self.inner.core.lock().store()?.thread(thread_id)?.ok_or_else(|| format!("unknown thread {thread_id}"))?;
        if record.role.as_deref() != Some(ROLE) {
            return Ok(());
        }
        if let Some((model, effort)) = model_change(&record, &crate::settings::get_settings()) {
            self.set_model(thread_id, &model, effort.as_deref(), &model).await?;
        }
        Ok(())
    }
}

/// What `lotus_chat_delegate` answers for a delegation that waits for a slot.
pub(super) fn queued_note(cap: usize) -> Value {
    json!(format!("queued: {cap} of your threads are running; it starts by itself when one finishes"))
}
