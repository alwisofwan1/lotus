//! The user's ways of working on this machine (ADR-0074): their clicks, and the tools
//! `lotus_recipe_*`. The rules live in `lotus_automation::recipe`.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use lotus_automation::recipe::{Proposal, Recipe, RecipeAct, Recipes, Run, RunAct, StepReport};
use lotus_automation::{Clock, Store, SystemClock};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

use super::{runtime, AutomationRuntime};
use crate::chat_runtime::ChatRuntime;
use crate::mcp_ipc::SharedState;
use crate::AppError;

/// One tool call, and the chat it came from. The chat draws the answer itself, live, from its ids.
#[derive(Debug, Deserialize)]
struct Call {
    caller: Option<String>,
    #[serde(flatten)]
    tool: RecipeTool,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "tool", content = "args")]
enum RecipeTool {
    #[serde(rename = "lotus_recipe_propose")]
    Propose(Box<Proposal>),
    #[serde(rename = "lotus_recipe_list")]
    List {},
    #[serde(rename = "lotus_recipe_start")]
    Start { id: String },
    #[serde(rename = "lotus_recipe_step")]
    Step(StepReport),
}

/// The shelf, with every saved way written as a skill where Claude and Codex look.
pub(super) fn shelf(store: &Arc<Store>) -> Recipes {
    let homes = [crate::paths::claude_dir(), crate::paths::home_dir().join(".agents")];
    let recipes = Recipes::new(Arc::clone(store), homes.map(|home| home.join("skills")).into());
    recipes.install();
    recipes
}

fn summary(recipe: &Recipe) -> Value {
    json!({ "id": recipe.id, "title": recipe.title, "when": recipe.when, "steps": recipe.steps, "uses": recipe.uses })
}

fn progress(run: &Run) -> Value {
    let steps: Vec<_> = run.steps.iter().enumerate().map(|(i, s)| json!({ "step": i + 1, "text": s.text, "ask": s.ask, "state": s.state })).collect();
    json!({ "run": run.id, "title": run.title, "steps": steps })
}

impl AutomationRuntime {
    fn run_recipe_tool(&self, tool: RecipeTool, outside: bool) -> Result<Value, String> {
        let (now, new_id) = (SystemClock.now_ms(), || uuid::Uuid::new_v4().to_string());
        let answer = match tool {
            RecipeTool::List {} => return Ok(json!({ "recipes": self.recipes.saved()?.iter().map(summary).collect::<Vec<_>>() })),
            RecipeTool::Propose(ask) => {
                let draft = self.recipes.propose(*ask, new_id(), outside, now)?;
                json!({ "draft": summary(&draft), "next": "The user sees it with a Save button. It is not saved until they click." })
            }
            RecipeTool::Start { id } => progress(&self.recipes.start(&id, new_id(), now)?),
            RecipeTool::Step(report) => progress(&self.recipes.report(&report)?),
        };
        self.changed();
        Ok(answer)
    }
}

/// `/v1/recipes`: the MCP tools `lotus_recipe_*`. They only draft and record, so no card asks.
pub async fn recipes_tool(State(state): State<SharedState>, Json(body): Json<Value>) -> Response {
    let refuse = |status: StatusCode, error: String| (status, Json(json!({ "ok": false, "error": error }))).into_response();
    let Call { caller, tool } = match serde_json::from_value(body) {
        Ok(call) => call,
        Err(e) => return refuse(StatusCode::BAD_REQUEST, format!("request: {e}")),
    };
    let Some(app) = state.app_handle() else {
        return refuse(StatusCode::SERVICE_UNAVAILABLE, "Lotus is still starting".into());
    };
    let outside = caller.is_some_and(|chat| app.try_state::<ChatRuntime>().is_some_and(|chats| chats.has_read_outside(&chat)));
    match runtime(&app).map(|host| host.run_recipe_tool(tool, outside)) {
        Ok(Ok(answer)) => Json(json!({ "ok": true, "body": answer.to_string() })).into_response(),
        Ok(Err(e)) => refuse(StatusCode::BAD_REQUEST, e),
        Err(e) => refuse(StatusCode::SERVICE_UNAVAILABLE, e.to_string()),
    }
}

/// The user's own; or the named ones, whatever became of them.
#[tauri::command]
pub async fn lotusbot_recipes(app: AppHandle, ids: Option<Vec<String>>) -> Result<Vec<Recipe>, AppError> {
    let recipes = &runtime(&app)?.recipes;
    let found = match ids {
        None => recipes.saved(),
        Some(ids) => ids.iter().filter_map(|id| recipes.get(id).transpose()).collect(),
    };
    found.map_err(crate::error::other)
}

/// The only way a draft becomes the user's: their click, with the words they saw.
#[tauri::command]
pub async fn lotusbot_recipe_act(app: AppHandle, id: String, act: RecipeAct) -> Result<Recipe, AppError> {
    let host = runtime(&app)?;
    let recipe = host.recipes.act(&id, act).map_err(crate::error::other)?;
    host.changed();
    Ok(recipe)
}

#[tauri::command]
pub async fn lotusbot_recipe_run(app: AppHandle, id: String) -> Result<Option<Run>, AppError> {
    runtime(&app)?.recipes.run(&id).map_err(crate::error::other)
}

#[tauri::command]
pub async fn lotusbot_recipe_run_act(app: AppHandle, id: String, act: RunAct) -> Result<Run, AppError> {
    let host = runtime(&app)?;
    let run = host.recipes.act_on_run(&id, &act).map_err(crate::error::other)?;
    host.changed();
    Ok(run)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The calls as `scripts/lotus-mcp-recipe-tools.mjs` sends them.
    #[test]
    fn a_tool_call_reads_as_the_sidecar_sends_it() {
        let read = |tool: &str, args: Value| serde_json::from_value::<Call>(json!({ "tool": tool, "args": args, "caller": "c1" }));
        let steps = json!([{ "text": "Check CI" }, { "text": "Deploy", "ask": true }]);
        let call = read("lotus_recipe_propose", json!({ "title": "Deploy Orbit", "when": "deploy", "steps": steps, "lang": "id", "from": "Rina", "offer": true })).unwrap();
        assert_eq!(call.caller.as_deref(), Some("c1"));
        assert!(matches!(call.tool, RecipeTool::Propose(ask) if ask.offer && ask.steps[1].ask && !ask.steps[0].ask));
        assert!(matches!(read("lotus_recipe_list", json!({})).unwrap().tool, RecipeTool::List {}));
        assert!(matches!(read("lotus_recipe_start", json!({ "id": "r1" })).unwrap().tool, RecipeTool::Start { .. }));
        assert!(matches!(read("lotus_recipe_step", json!({ "run": "u1", "step": 2, "state": "ask", "go": "Deploy now" })).unwrap().tool, RecipeTool::Step(r) if r.step == 2));
        assert!(read("lotus_recipe_save", json!({ "id": "r1" })).is_err(), "an agent has no way to save");
        assert!(read("lotus_recipe_propose", json!({ "steps": steps, "state": "saved" })).is_err());
    }
}
