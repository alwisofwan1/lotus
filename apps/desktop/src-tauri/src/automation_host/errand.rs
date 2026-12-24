//! The user's errands with LotusBot on this machine (ADR-0072): their clicks, and the tools
//! `lotus_remind_*` that LotusBot answers with. The rules live in `lotus_automation::watch::errand`.

use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use lotus_automation::watch::errand::{Day, ErrandState, NewErrand, NudgeKind, Occasion};
use lotus_automation::watch::lookout::Happening;
use lotus_automation::watch::story::Lang;
use lotus_automation::watch::{Errand, ErrandAct};
use lotus_automation::{Clock, SystemClock};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::{runtime, AutomationRuntime};
use crate::mcp_ipc::SharedState;
use crate::AppError;

/// The longest a tool call may take: looking a pull request up before waiting for it.
pub(crate) const LOOK_UP_BUDGET: Duration = Duration::from_secs(30);

/// One tool call. The chat draws the errands of the answer itself, live, from their ids.
#[derive(Debug, Deserialize)]
#[serde(tag = "tool", content = "args")]
enum ErrandTool {
    #[serde(rename = "lotus_remind_set")]
    Set(Box<SetArgs>),
    #[serde(rename = "lotus_remind_list")]
    List {},
    #[serde(rename = "lotus_remind_end")]
    End(EndArgs),
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
struct SetArgs {
    /// Set: change this one instead of keeping a new one.
    id: Option<String>,
    title: String,
    at: Option<String>,
    exact: bool,
    person: String,
    lang: Lang,
    wait_for: Option<WaitFor>,
    reminders: Reminders,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct WaitFor {
    #[serde(rename = "ref")]
    reference: String,
    what: Happening,
}

/// Which reminders to turn on or off; one not named stays as it is.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
struct Reminders {
    day_before: Option<bool>,
    morning: Option<bool>,
    half_hour: Option<bool>,
}

impl Reminders {
    fn wanted(&self) -> impl Iterator<Item = (NudgeKind, bool)> {
        [(NudgeKind::DayBefore, self.day_before), (NudgeKind::Morning, self.morning), (NudgeKind::HalfHour, self.half_hour)]
            .into_iter()
            .filter_map(|(kind, on)| Some((kind, on?)))
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct EndArgs {
    id: String,
    /// The user did it, rather than wants no reminder.
    #[serde(default)]
    done: bool,
}

impl AutomationRuntime {
    /// Those still open; or the named ones, whatever became of them.
    fn errands(&self, ids: Option<Vec<String>>) -> Result<Vec<Value>, String> {
        let errands = &self.watch.errands;
        let found = match ids {
            None => errands.open()?,
            Some(ids) => ids.iter().filter_map(|id| errands.get(id).transpose()).collect::<Result<_, _>>()?,
        };
        Ok(found.iter().map(Errand::view).collect())
    }

    fn act_on_errand(&self, id: &str, act: ErrandAct) -> Result<Errand, String> {
        let errand = self.watch.errands.act(id, act, SystemClock.now_ms())?;
        self.changed();
        Ok(errand)
    }

    async fn run_errand_tool(&self, tool: ErrandTool) -> Result<Value, String> {
        let tz = self.watch.errands.timezone();
        let answer = |errands: &[Errand], problems: Vec<String>| {
            let mut answer = json!({ "errands": errands.iter().map(|e| e.summary(tz)).collect::<Vec<_>>() });
            if !problems.is_empty() {
                answer["problems"] = json!(problems);
            }
            answer
        };
        match tool {
            ErrandTool::List {} => Ok(answer(&self.watch.errands.open()?, vec![])),
            ErrandTool::End(EndArgs { id, done }) => {
                let act = if done { ErrandAct::Done {} } else { ErrandAct::Cancel {} };
                Ok(answer(&[self.act_on_errand(&id, act)?], vec![]))
            }
            ErrandTool::Set(args) => {
                let (errand, problems) = self.set_errand(*args).await?;
                Ok(answer(&[errand], problems))
            }
        }
    }

    /// The errand as it now is, and which of the wanted reminders could not be set.
    async fn set_errand(&self, args: SetArgs) -> Result<(Errand, Vec<String>), String> {
        let (errands, now) = (&self.watch.errands, SystemClock.now_ms());
        let day = args
            .at
            .as_deref()
            .map(|at| Day::parse(at, errands.timezone()).ok_or_else(|| format!("{at:?}: give `at` as YYYY-MM-DDTHH:MM or YYYY-MM-DD")))
            .transpose()?;
        let mut errand = if let Some(id) = &args.id {
            let open = errands.get(id)?.ok_or("there is no reminder with that id; see lotus_remind_list")?;
            if args.wait_for.is_some() || args.exact || !args.title.is_empty() || !args.person.is_empty() {
                return Err("only `at` and `reminders` can change; for the rest, end it and set a new one".into());
            }
            match day {
                Some(day) => self.act_on_errand(id, ErrandAct::Move { at_ms: day.at_ms, all_day: day.all_day })?,
                None => open,
            }
        } else {
            let occasion = match (day, args.wait_for) {
                (Some(day), None) => Occasion::Day(day),
                (None, Some(wait)) => Occasion::Event(self.watch.github.wait(&wait.reference, wait.what, now).await?),
                _ => return Err("give one of `at` and `waitFor`".into()),
            };
            let new = NewErrand {
                id: uuid::Uuid::new_v4().to_string(),
                title: args.title,
                person: args.person.trim().to_string(),
                lang: args.lang,
                person_lang: args.lang,
                occasion,
                exact: args.exact,
                signal: None,
            };
            let errand = new.plan(now, errands.timezone())?;
            errands.keep(&errand)?;
            self.changed();
            errand
        };
        let mut problems = Vec::new();
        for (kind, on) in args.reminders.wanted() {
            match self.act_on_errand(&errand.id, ErrandAct::Nudge { kind, on }) {
                Ok(changed) => errand = changed,
                Err(e) => problems.push(format!("{}: {e}", json!(kind).as_str().unwrap_or_default())),
            }
        }
        if errand.state != ErrandState::Open {
            problems.push("this one is finished: nothing will be told".into());
        }
        Ok((errand, problems))
    }
}

/// `/v1/errands`: the MCP tools `lotus_remind_*`. They only write Lotus's own list, so no card asks.
pub async fn errands_tool(State(state): State<SharedState>, Json(body): Json<Value>) -> Response {
    let refuse = |status: StatusCode, error: String| (status, Json(json!({ "ok": false, "error": error }))).into_response();
    let tool: ErrandTool = match serde_json::from_value(body) {
        Ok(tool) => tool,
        Err(e) => return refuse(StatusCode::BAD_REQUEST, format!("request: {e}")),
    };
    let Some(app) = state.app_handle() else {
        return refuse(StatusCode::SERVICE_UNAVAILABLE, "Lotus is still starting".into());
    };
    let host = match runtime(&app) {
        Ok(host) => host,
        Err(e) => return refuse(StatusCode::SERVICE_UNAVAILABLE, e.to_string()),
    };
    match crate::mcp_ipc::routes::within(LOOK_UP_BUDGET, "looking it up on GitHub", host.run_errand_tool(tool)).await {
        Ok(Ok(answer)) => Json(json!({ "ok": true, "body": answer.to_string() })).into_response(),
        Ok(Err(e)) => refuse(StatusCode::BAD_REQUEST, e),
        Err(too_long) => too_long,
    }
}

#[tauri::command]
pub async fn lotusbot_errands(app: AppHandle, ids: Option<Vec<String>>) -> Result<Vec<Value>, AppError> {
    runtime(&app)?.errands(ids).map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_errand_act(app: AppHandle, id: String, act: ErrandAct) -> Result<Value, AppError> {
    runtime(&app)?.act_on_errand(&id, act).map(|e| e.view()).map_err(crate::error::other)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The calls as `scripts/lotus-mcp-remind-tools.mjs` sends them.
    #[test]
    fn a_tool_call_reads_as_the_sidecar_sends_it() {
        let read = |tool: &str, args: Value| serde_json::from_value::<ErrandTool>(json!({ "tool": tool, "args": args }));
        let Ok(ErrandTool::Set(set)) = read("lotus_remind_set", json!({ "title": "Deploy Orbit", "at": "2026-12-29T14:00", "lang": "id", "reminders": { "halfHour": true } })) else {
            panic!("not a set")
        };
        assert_eq!(set.lang, Lang::Id);
        assert_eq!(set.reminders.wanted().collect::<Vec<_>>(), [(NudgeKind::HalfHour, true)]);
        let wait = read("lotus_remind_set", json!({ "title": "Look", "waitFor": { "ref": "acme/acme-web#412", "what": "merged" } }));
        assert!(matches!(wait, Ok(ErrandTool::Set(set)) if set.wait_for.as_ref().is_some_and(|w| w.what == Happening::Merged)));
        assert!(matches!(read("lotus_remind_list", json!({})), Ok(ErrandTool::List {})));
        assert!(matches!(read("lotus_remind_end", json!({ "id": "e1", "done": true })), Ok(ErrandTool::End(EndArgs { done: true, .. }))));
        assert!(read("lotus_remind_set", json!({ "title": "x", "channel": "C1" })).is_err());
    }
}
