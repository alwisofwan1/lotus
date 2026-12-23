//! What the automations that speak through LotusBot share: the way into its chat, and how
//! Settings finds the one automation behind a switch.

use lotus_automation::{Automation, BoxFuture};
use serde::Serialize;
use tauri::AppHandle;

use super::AutomationRuntime;

/// The "→ LotusBot" output (#385): posts a run's result into LotusBot's chat through the Chat
/// runtime, looked up on each post because it is managed after the automation host starts.
pub struct ChatLotusBot(pub AppHandle);

impl lotus_automation::lotusbot::LotusBotPoster for ChatLotusBot {
    fn post(&self, post: lotus_automation::lotusbot::LotusBotPost) -> BoxFuture<Result<(), String>> {
        use tauri::Manager;
        let result = match self.0.try_state::<crate::chat_runtime::ChatRuntime>() {
            Some(chat) => chat.post_to_lotusbot(crate::chat_runtime::LotusBotPost {
                automation_id: post.automation_id,
                automation_name: post.automation_name,
                run_id: post.run_id,
                text: post.text,
                card: post.card,
            }),
            None => Err("Chat is not running".into()),
        };
        Box::pin(async move { result })
    }
}

/// An automation's newest run, for its status line in Settings.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LastRunView {
    pub status: String,
    pub detail: Option<String>,
    pub at_ms: i64,
}

impl AutomationRuntime {
    /// The one automation of `kind`: Settings makes at most one.
    pub(super) fn the_one(&self, kind: &str) -> Result<Option<Automation>, String> {
        let automations = self.store.list_automations().map_err(|e| e.to_string())?;
        Ok(automations.into_iter().find(|a| a.action.kind == kind))
    }

    pub(super) fn last_run(&self, automation_id: &str) -> Result<Option<LastRunView>, String> {
        let runs = self.store.list_runs(200).map_err(|e| e.to_string())?;
        Ok(runs.into_iter().find(|e| e.run.automation_id == automation_id).map(|e| LastRunView {
            status: format!("{:?}", e.run.status).to_lowercase(),
            detail: e.run.detail,
            at_ms: e.run.finished_at_ms.unwrap_or(e.run.created_at_ms),
        }))
    }
}
