//! A lead hears about the chats it started (#393, ADR-0076). It does not have to sit in
//! `lotus_chat_wait`: it delegates, ends its turn, and the user can talk to it meanwhile.
//!
//! A child is *owed* to its lead from the moment it gets work (`delegate`, `tell`) until the lead
//! has its result. Once the lead is idle and an owed child stopped, Lotus sends the lead one short
//! note naming every such child; the lead then reads the results with `lotus_chat_wait` and reports.
//! A child that asks something wakes its lead too, once per request, and stays owed. A child already
//! collected with `lotus_chat_wait` is not reported again, so a lead that waits in its own turn costs
//! no extra turn. LotusBot is also owed any later turn of its own children, but not their requests:
//! those are cards it shows elsewhere.
//!
//! The owed list is kept in the chat store, so a restart forgets nothing.

use std::collections::HashMap;
use std::time::Duration;

use super::lotusbot::Kind;
use super::store::{Store, ThreadRecord};
use super::{now_ms, ChatRuntime, Core};

/// How long after a turn ends the lead's note waits, so children ending together make one note.
/// A child with background tasks still running is looked at again after the same delay.
pub const DELAY: Duration = Duration::from_millis(1500);

/// A message sent just before `lotus_chat_wait` began still ends that wait: it was written while the
/// lead was composing the call.
const JUST_BEFORE_MS: i64 = 10_000;

/// Where each owed child stands when Lotus looks.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Ready {
    /// It stopped: report it now.
    Now,
    /// It waits on somebody; `true` when a permission is among the requests, which only the user grants.
    Asks(bool),
    /// Still settling: look again soon.
    Soon,
    /// Its next turn end (or request) is the next look.
    Later,
}

fn title(t: &ThreadRecord) -> String {
    t.title.clone().unwrap_or_else(|| "Untitled chat".into())
}

/// The text the timeline shows for a wake note instead of a message bubble (`timeline.ts`).
fn shown_line(done: &[ThreadRecord], asks: &[(ThreadRecord, bool)]) -> String {
    let mut parts = Vec::new();
    match done {
        [] => {}
        [one] => parts.push(format!("Finished: {}", title(one))),
        many => parts.push(format!("{} chats finished: {}", many.len(), many.iter().map(title).collect::<Vec<_>>().join(", "))),
    }
    for (t, permission) in asks {
        parts.push(format!("{}: {}", if *permission { "Needs you" } else { "Asks" }, title(t)));
    }
    parts.join(" · ")
}

fn listed<'a>(children: impl Iterator<Item = &'a ThreadRecord>) -> (String, String) {
    let (mut lines, mut ids) = (Vec::new(), Vec::new());
    for t in children {
        lines.push(format!("- \"{}\" (chatId {})", title(t), t.id));
        ids.push(format!("\"{}\"", t.id));
    }
    (lines.join("\n"), ids.join(", "))
}

/// The message the lead receives. The `shown` attribute is what the user reads in its timeline.
fn note(done: &[ThreadRecord], asks: &[(ThreadRecord, bool)]) -> String {
    let attr = shown_line(done, asks).replace(['"', '<', '>'], "'");
    let mut body = String::from("Lotus, not the user: news from chats you started, while you were idle.");
    if !done.is_empty() {
        let (list, ids) = listed(done.iter());
        body.push_str(&format!(
            "\n\nThese have stopped:\n{list}\nRead their results with lotus_chat_wait (chatIds [{ids}]), then tell the user in a \
             few lines what each one did or why it stopped. The user can also write to these chats and answer them directly, so an \
             answer you did not pass on came from the user. Do not start new work unless the user already asked for it."
        ));
    }
    if !asks.is_empty() {
        let (list, ids) = listed(asks.iter().map(|(t, _)| t));
        body.push_str(&format!(
            "\n\nThese wait for an answer:\n{list}\nRead what they ask with lotus_chat_wait (chatIds [{ids}]). Answer a question with \
             lotus_chat_answer when the user's task already settles it; otherwise ask the user. A permission is only the user's to \
             grant: tell them which chat needs it and what for."
        ));
    }
    body.push_str("\n\nThen end your turn: Lotus wakes you again for the chats still working.");
    format!("<lotus-notice shown=\"{attr}\">{body}</lotus-notice>")
}

/// The owed children by lead, as the last run left them. A lead or child deleted since is left out.
pub(super) fn load(store: &Store) -> HashMap<String, Vec<String>> {
    let read = || -> rusqlite::Result<Vec<(String, String)>> {
        store.conn.execute_batch("CREATE TABLE IF NOT EXISTS chat_owed (lead_id TEXT NOT NULL, child_id TEXT NOT NULL, PRIMARY KEY (lead_id, child_id));")?;
        let mut stmt = store.conn.prepare(
            "SELECT o.lead_id, o.child_id FROM chat_owed o JOIN chat_threads l ON l.id = o.lead_id JOIN chat_threads c ON c.id = o.child_id ORDER BY o.rowid",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect()
    };
    let mut owed: HashMap<String, Vec<String>> = HashMap::new();
    match read() {
        Ok(rows) => rows.into_iter().for_each(|(lead, child)| owed.entry(lead).or_default().push(child)),
        Err(error) => eprintln!("[chat-runtime] owed chats not read: {error}"),
    }
    owed
}

impl Core {
    /// Changes the owed list and writes it down when that changed it.
    fn change_owed(&mut self, change: impl FnOnce(&mut HashMap<String, Vec<String>>)) {
        let before = self.wake_pending.clone();
        change(&mut self.wake_pending);
        self.wake_pending.retain(|_, children| !children.is_empty());
        if self.wake_pending == before {
            return;
        }
        let rows: Vec<(String, String)> =
            self.wake_pending.iter().flat_map(|(lead, children)| children.iter().map(move |c| (lead.clone(), c.clone()))).collect();
        let Ok(store) = self.store() else { return };
        let saved = (|| {
            let tx = store.conn.unchecked_transaction()?;
            tx.execute("DELETE FROM chat_owed", [])?;
            for (lead, child) in &rows {
                tx.execute("INSERT INTO chat_owed (lead_id, child_id) VALUES (?1, ?2)", [lead, child])?;
            }
            tx.commit()
        })();
        if let Err(error) = saved {
            eprintln!("[chat-runtime] owed chats not saved: {error}");
        }
    }
}

fn add(owed: &mut HashMap<String, Vec<String>>, lead: &str, child: &str) {
    let children = owed.entry(lead.to_string()).or_default();
    if !children.iter().any(|id| id == child) {
        children.push(child.to_string());
    }
}

impl ChatRuntime {
    /// `child` was just given work by `lead`, which will hear when it stops.
    pub(super) fn owe(&self, lead: &str, child: &str) {
        self.inner.core.lock().change_owed(|owed| add(owed, lead, child));
        self.look(child);
    }

    /// Whether a chat waits for news of one it started: idle, but not done with its own task.
    pub(super) fn owes(&self, lead: &str) -> bool {
        self.inner.core.lock().wake_pending.contains_key(lead)
    }

    /// A thread ended a turn (or its session).
    pub(super) fn after_turn_end(&self, thread_id: &str) {
        if let Ok(Some((Kind::Descendant, root))) = self.lotusbot_lineage(thread_id) {
            let mut core = self.inner.core.lock();
            let parent = core.store().ok().and_then(|s| s.thread(thread_id).ok().flatten()).and_then(|t| t.parent_id);
            if parent.as_deref() == Some(root.as_str()) {
                core.change_owed(|owed| add(owed, &root, thread_id));
            }
        }
        self.look(thread_id);
    }

    /// Something about a thread changed (a turn ended, it asks something, its check ended): a moment
    /// for it and every chat above it to hear the news. A chat owed nothing is not scheduled.
    pub(super) fn look(&self, thread_id: &str) {
        let mut leads = Vec::new();
        {
            let mut core = self.inner.core.lock();
            if core.wake_pending.is_empty() {
                return;
            }
            let Ok(store) = core.store() else { return };
            let mut at = Some(thread_id.to_string());
            // Capped like `lineage`, so a parent cycle cannot hang it.
            while let Some(id) = at.filter(|_| leads.len() < 16) {
                at = store.thread(&id).ok().flatten().and_then(|t| t.parent_id);
                leads.push(id);
            }
        }
        for lead in leads {
            self.schedule_wake(lead);
        }
    }

    /// Lotus started: the owed children this Lotus ran were cut off with it, so their leads hear now.
    pub async fn resume_wakes(&self) {
        let owed = self.inner.core.lock().wake_pending.clone();
        for (lead, children) in owed {
            for id in std::iter::once(&lead).chain(&children) {
                // Loading a thread closes the turn the last run left open.
                if let Err(error) = self.inner.core.lock().run(id).map(|_| ()) {
                    eprintln!("[chat-runtime] {id} not loaded for its lead: {error}");
                }
                // Out of quota when Lotus closed: its timer went with that run.
                if self.paused_until(id).is_some() {
                    self.schedule_resume(id);
                }
            }
            self.schedule_wake(lead);
        }
    }

    /// The lead has these chats' results (`lotus_chat_wait`), stopped them, or they are gone.
    pub(super) fn collected(&self, ids: &[String]) {
        self.inner.core.lock().change_owed(|owed| owed.values_mut().for_each(|children| children.retain(|id| !ids.contains(id))));
    }

    /// The user wrote to a chat whose turn runs: a `lotus_chat_wait` it sits in ends now.
    pub(super) fn user_wrote(&self, thread_id: &str) {
        self.inner.core.lock().wrote.insert(thread_id.to_string(), now_ms());
    }

    /// Whether the user wrote to `lead` since its wait began at `since` (ms). True once per message.
    pub(super) fn take_user_wrote(&self, lead: &str, since: i64) -> bool {
        let mut core = self.inner.core.lock();
        core.wrote.remove(lead).is_some_and(|at| at >= since - JUST_BEFORE_MS)
    }

    fn schedule_wake(&self, lead: String) {
        let delay = {
            let mut core = self.inner.core.lock();
            if !core.wake_pending.contains_key(&lead) || !core.wake_scheduled.insert(lead.clone()) {
                return;
            }
            core.wake_delay
        };
        // Events arrive on the bridge's tokio task; a unit test feeding them has no runtime.
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            self.inner.core.lock().wake_scheduled.remove(&lead);
            return;
        };
        let runtime = self.clone();
        handle.spawn(async move {
            tokio::time::sleep(delay).await;
            runtime.inner.core.lock().wake_scheduled.remove(&lead);
            runtime.wake(&lead).await;
        });
    }

    /// The requests `thread_id` waits on that its lead has not heard of, and whether a permission is
    /// among them.
    fn untold(&self, thread_id: &str) -> Option<bool> {
        let core = self.inner.core.lock();
        let run = core.runs.get(thread_id)?;
        let new: Vec<&String> = run.pending_interactions.iter().filter(|id| !core.wake_told.contains(*id)).collect();
        (!new.is_empty()).then(|| new.iter().any(|id| !run.pending_questions.contains(*id)))
    }

    /// The lead has heard what these chats ask.
    pub(super) fn told(&self, ids: &[String]) {
        let mut core = self.inner.core.lock();
        let asked: Vec<String> = ids.iter().filter_map(|id| core.runs.get(id)).flat_map(|r| r.pending_interactions.iter().cloned()).collect();
        core.wake_told.extend(asked);
    }

    /// The chat whose request speaks for `thread_id`: its verifier while that one checks it.
    pub(super) fn asker(&self, thread_id: &str) -> String {
        let verifier = self.verify_state(thread_id).filter(|v| v.status == "verifying").and_then(|v| v.verifier_id);
        verifier.filter(|v| self.untold(v).is_some()).unwrap_or_else(|| thread_id.to_string())
    }

    fn ready(&self, thread: &ThreadRecord, bot: bool) -> Ready {
        if !bot {
            if let Some(permission) = self.untold(&self.asker(&thread.id)) {
                return Ready::Asks(permission);
            }
        }
        // The end of its check is the next look (`start_verify`).
        if self.verify_state(&thread.id).is_some_and(|v| v.status == "verifying") {
            return Ready::Later;
        }
        match self.chat_state(thread) {
            // A turn running or waiting on the user: its end is the next look.
            _ if thread.status.is_some() => Ready::Later,
            "done" => Ready::Now,
            // It waits for chats it started itself, and takes another turn when they stop.
            "working" if self.owes(&thread.id) => Ready::Later,
            // Ended moments ago, nothing left in the background: report it now. `lotus_chat_wait`
            // waits 10 s more for a turn Claude might start by itself (Verify needs that); here a
            // turn that does start is the lead's to see in the rail, so the wait buys nothing.
            "working" if !self.has_background(&thread.id) => Ready::Now,
            "working" => Ready::Soon,
            // Running, waiting on the user, queued, starting or out of quota: its turn ends later.
            _ => Ready::Later,
        }
    }

    /// `take_news` as the note the lead would get.
    #[cfg(test)]
    pub(super) fn take_wake(&self, lead: &str) -> (Option<String>, bool) {
        self.take_news(lead).map_or((None, false), |(done, asks, soon)| {
            ((!done.is_empty() || !asks.is_empty()).then(|| note(&done, &asks)), soon)
        })
    }

    /// Who stopped and who asks (`true` = a permission), when `lead` is idle; children that stopped are
    /// no longer owed. Also whether to look again soon (a child still settling).
    #[allow(clippy::type_complexity)]
    fn take_news(&self, lead: &str) -> Option<(Vec<ThreadRecord>, Vec<(ThreadRecord, bool)>, bool)> {
        let threads = self.list_threads().ok()?;
        let Some(record) = threads.iter().find(|t| t.id == lead) else {
            self.inner.core.lock().change_owed(|owed| drop(owed.remove(lead)));
            return None;
        };
        // A running lead may collect with lotus_chat_wait; its turn's end is the next look.
        let starting = self.inner.core.lock().lotusbot_starting.contains(lead);
        if record.archived || record.status.is_some() || starting {
            return None;
        }
        let bot = record.role.as_deref() == Some(super::lotusbot::ROLE);
        let owed = self.inner.core.lock().wake_pending.get(lead).cloned().unwrap_or_default();
        let (mut done, mut asks, mut gone, mut soon) = (Vec::new(), Vec::new(), Vec::new(), false);
        for id in owed {
            // A deleted child has nothing to report.
            let Some(thread) = threads.iter().find(|t| t.id == id) else {
                gone.push(id);
                continue;
            };
            match self.ready(thread, bot) {
                Ready::Now => {
                    gone.push(id);
                    done.push(thread.clone());
                }
                Ready::Asks(permission) => {
                    self.told(&[self.asker(&id)]);
                    asks.push((thread.clone(), permission));
                }
                Ready::Soon => soon = true,
                Ready::Later => {}
            }
        }
        self.collected(&gone);
        // A wake is Lotus, not the user: what LotusBot read from outside before it still holds
        // prompts back in the wake's turn (ADR-0070 §13).
        let mut core = self.inner.core.lock();
        if !(done.is_empty() && asks.is_empty()) && core.outside_seen.contains(lead) {
            core.outside_next_turn.insert(lead.to_string());
        }
        Some((done, asks, soon))
    }

    async fn wake(&self, lead: &str) {
        let Some((done, asks, soon)) = self.take_news(lead) else { return };
        if !done.is_empty() || !asks.is_empty() {
            let short = uuid::Uuid::new_v4().simple().to_string()[..6].to_string();
            if let Err(error) = self.send(lead, &note(&done, &asks), &format!("wake-{short}"), Vec::new()).await {
                eprintln!("[chat-runtime] could not tell {lead} about its chats: {error}");
                // Still owed: the lead hears at the next look.
                self.inner.core.lock().change_owed(|owed| done.iter().for_each(|t| add(owed, lead, &t.id)));
            }
        }
        if soon {
            self.schedule_wake(lead.to_string());
        }
    }

    fn has_background(&self, thread_id: &str) -> bool {
        self.inner.core.lock().runs.get(thread_id).is_some_and(|r| r.background > 0)
    }

    /// What `lotus_chat_wait` reports. A chat its lead was already told has stopped is done at once: the
    /// settle time in `chat_state` would call it working for some seconds more, against that note.
    pub(super) fn wait_state(&self, thread: &ThreadRecord) -> &'static str {
        let state = self.chat_state(thread);
        let told = || !self.inner.core.lock().wake_pending.values().any(|children| children.contains(&thread.id));
        let idle = thread.status.is_none() && !self.owes(&thread.id) && !self.has_background(&thread.id);
        if state == "working" && idle && thread.parent_id.is_some() && told() { "done" } else { state }
    }

    /// Where a chat stands, apart from any verify loop on it.
    pub(super) fn chat_state(&self, thread: &ThreadRecord) -> &'static str {
        match thread.status {
            Some(status) => status,
            // Waiting for a free slot under LotusBot (ADR-0070 §14).
            None if self.is_queued(&thread.id) => "queued",
            // Not started yet: the message is sent but its turn has not begun.
            None if thread.last_turn_ended_at.is_none() => "starting",
            // Out of quota: Lotus sends it on when the limit resets.
            None if self.paused_until(&thread.id).is_some() => "paused",
            // Its turn ended but background work runs on, or just settled: it wakes by itself.
            None if self.still_busy(&thread.id) => "working",
            None => "done",
        }
    }
}

#[cfg(test)]
#[path = "wake_tests.rs"]
mod tests;
