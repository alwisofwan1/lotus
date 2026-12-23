//! Settings › LotusBot › Morning summary (#388), and the brief it posted last.

use lotus_automation::morning_summary::{new_morning_summary, simple_schedule, MorningConfig, KIND};
use lotus_automation::{Clock, SystemClock};
use serde::{Deserialize, Serialize};

use super::lotusbot::LastRunView;
use super::{runtime, system_timezone, AutomationRuntime};
use crate::AppError;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LatestBrief {
    pub automation: String,
    pub brief: serde_json::Value,
}

#[derive(Debug, Serialize)]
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
    pub last_run: Option<LastRunView>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MorningSummaryForm {
    pub enabled: bool,
    pub days: Vec<String>,
    pub time: String,
    pub prs: bool,
    pub chats: bool,
    pub tasks: bool,
}

impl AutomationRuntime {
    /// The last morning brief that was posted, for the card that shows it over the window
    /// (mockups/lotusbot-brief-arrival.html). Which ones the user has seen is the UI's to keep.
    pub fn latest_brief(&self) -> Result<Option<LatestBrief>, String> {
        let Some(a) = self.the_one(KIND)? else { return Ok(None) };
        let Some(draft) = self.store.last_result(&a.id).map_err(|e| e.to_string())? else { return Ok(None) };
        let brief = &draft.content["brief"];
        if draft.kind != KIND || !brief.is_object() {
            return Ok(None);
        }
        Ok(Some(LatestBrief { automation: a.name, brief: brief.clone() }))
    }

    /// The one `morning_summary` automation, if any.
    pub fn morning_summary(&self) -> Result<Option<MorningSummaryView>, String> {
        let Some(a) = self.the_one(KIND)? else { return Ok(None) };
        let config: MorningConfig = serde_json::from_value(a.action.config.clone()).unwrap_or_default();
        let schedule = a.trigger.config.get("cron").and_then(|c| c.as_str()).and_then(simple_schedule);
        let (days, time) = schedule.unwrap_or_else(|| (Vec::new(), String::new()));
        let now = SystemClock.now_ms();
        Ok(Some(MorningSummaryView {
            enabled: a.enabled,
            days,
            time,
            prs: config.prs,
            chats: config.chats,
            tasks: config.tasks,
            next_run_ms: if a.enabled { lotus_automation::views::next_run_ms(&a, now) } else { None },
            last_run: self.last_run(&a.id)?,
            id: a.id,
        }))
    }

    /// Creates the morning summary on first use, else replaces its schedule and lists; on/off as given.
    pub fn save_morning_summary(&self, form: MorningSummaryForm) -> Result<MorningSummaryView, String> {
        let config = MorningConfig { prs: form.prs, chats: form.chats, tasks: form.tasks };
        let days: Vec<&str> = form.days.iter().map(String::as_str).collect();
        let new = new_morning_summary(&days, &form.time, &system_timezone(), &config)?;
        let id = match self.the_one(KIND)? {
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
}

#[tauri::command]
pub async fn lotusbot_latest_brief(app: tauri::AppHandle) -> Result<Option<LatestBrief>, AppError> {
    runtime(&app)?.latest_brief().map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_morning_summary(app: tauri::AppHandle) -> Result<Option<MorningSummaryView>, AppError> {
    runtime(&app)?.morning_summary().map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_save_morning_summary(app: tauri::AppHandle, form: MorningSummaryForm) -> Result<MorningSummaryView, AppError> {
    runtime(&app)?.save_morning_summary(form).map_err(crate::error::other)
}
