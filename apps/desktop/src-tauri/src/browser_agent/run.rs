//! `lotus_browser_run`: several steps in one call, in order, stopping at the first that fails.
//!
//! Every step goes through [`act`] (or `wait_for`), so each one passes the same gates as a single
//! call: Settings, the site question, and a question for every password, payment and file. The
//! steps in between take no snapshot, so refs from the agent's last one stay good for all of them.

use axum::http::StatusCode;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};
use tokio::time::{Duration, Instant};

use super::{act, page_call, page_script, ActRequest, Refused, ACTIONS};
use crate::browser_agent_nav::{wait_for, WaitRequest};
use crate::browser_page_rpc::PageRpc;
use crate::browser_targets::Reader;

pub const MAX_STEPS: usize = 20;
/// No step starts later than this after the first, so the whole run stays inside its route's budget.
pub const RUN_STARTS: Duration = Duration::from_secs(60);
/// The wait for a page that is still loading, then the snapshot, after the last step.
pub const LAST_LOOK: Duration = Duration::from_secs(8);
const LOAD_WAIT_MS: u64 = 5_000;
const SNAPSHOT_BUDGET: Duration = Duration::from_millis(2_500);
const WAIT: &str = "wait_for";

/// The steps as asked, or why they cannot run. Checked before the first one, so a typo in the last
/// step does not leave a form half done.
fn check(steps: &[Value]) -> Result<(), String> {
    if steps.is_empty() || steps.len() > MAX_STEPS {
        return Err(format!("steps must hold 1 to {MAX_STEPS} steps."));
    }
    for (i, step) in steps.iter().enumerate() {
        let kind = kind_of(step);
        if kind != WAIT && !ACTIONS.contains(&kind) {
            return Err(format!("Step {}: type must be one of: {}, {WAIT}.", i + 1, ACTIONS.join(", ")));
        }
    }
    Ok(())
}

fn kind_of(step: &Value) -> &str {
    step.get("type").and_then(Value::as_str).unwrap_or_default()
}

/// What one step says in the answer: whether it worked, and why not. Never the page itself.
fn line(kind: &str, result: &Result<Value, Refused>) -> Value {
    let mut out = json!({ "type": kind, "ok": false });
    match result {
        Err((_, why)) => out["error"] = json!(why),
        Ok(value) => {
            out["ok"] = json!(value["ok"] == true);
            for key in ["error", "note", "navigated", "asking"] {
                if !matches!(value[key], Value::Null | Value::Bool(false)) {
                    out[key] = value[key].clone();
                }
            }
        }
    }
    out
}

pub async fn run<R: Runtime>(
    app: &AppHandle<R>,
    reader: &Reader,
    pane_name: Option<String>,
    target: Option<String>,
    steps: Vec<Value>,
) -> Result<Value, Refused> {
    check(&steps).map_err(|why| (StatusCode::BAD_REQUEST, why))?;
    let wait = |text: Option<String>, text_gone: Option<String>, wait_ms: Option<u64>| {
        wait_for(app, reader, pane_name.clone(), WaitRequest { target: target.clone(), text, text_gone, wait_ms })
    };
    let total = steps.len();
    let begun = Instant::now();
    let mut done: Vec<Value> = Vec::with_capacity(total);
    let mut label = None;
    let (mut ok, mut loading, mut asking) = (true, false, false);
    for step in steps {
        if begun.elapsed() >= RUN_STARTS {
            done.push(json!({ "type": kind_of(&step), "ok": false, "error": "Not started: the steps before it took too long. Send the rest in a new call." }));
            ok = false;
            break;
        }
        let kind = kind_of(&step).to_string();
        let said = |key: &str| step.get(key).and_then(Value::as_str).map(str::to_string);
        let result = if kind == WAIT {
            let seconds = step.get("timeout").and_then(Value::as_f64).unwrap_or(10.0).clamp(0.5, 30.0);
            let (text, gone, began) = (said("text"), said("textGone"), super::steps::Began::now());
            let words = super::steps::waiting(text.as_deref(), gone.as_deref());
            let seen = wait(text, gone, Some((seconds * 1000.0) as u64)).await;
            began.end(app, reader, pane_name.clone(), target.as_deref(), words, &seen).await;
            seen
        } else {
            // The step before opened another page: let it draw first.
            if loading {
                let _ = wait(None, None, Some(LOAD_WAIT_MS)).await;
            }
            act(app, reader, pane_name.clone(), ActRequest { target: target.clone(), action: step, timeout_ms: Some(4_000), bare: true }).await
        };
        // Nothing ran yet: the refusal itself is the answer (no browser, Settings, a paused agent).
        if done.is_empty() {
            if let Err(refused) = result {
                return Err(refused);
            }
        }
        if let Ok(value) = &result {
            label = value["target"].as_str().map(str::to_string).or(label);
            loading = value["navigated"] == true;
            asking = value["asking"] == true;
        }
        let said = line(&kind, &result);
        ok = said["ok"] == true;
        done.push(said);
        // A page that asks the human a question takes no more steps until they answer.
        if !ok || asking {
            break;
        }
    }
    let mut out = json!({ "ok": ok && done.len() == total, "done": done.iter().filter(|s| s["ok"] == true).count(), "of": total, "steps": done });
    if let (Some(label), false) = (label, asking) {
        if loading {
            let _ = wait(None, None, Some(LOAD_WAIT_MS)).await;
        }
        out["target"] = json!(label);
        match look(app, reader, pane_name, target).await {
            Ok((url, snapshot)) => {
                out["url"] = json!(url);
                out["snapshot"] = snapshot;
            }
            Err(why) => out["note"] = json!(format!("No snapshot of the page after the steps: {why}")),
        }
    }
    Ok(out)
}

/// The page after the steps. It asks nobody: on a site the agent may not read it only says so.
async fn look<R: Runtime>(app: &AppHandle<R>, reader: &Reader, pane_name: Option<String>, target: Option<String>) -> Result<(String, Value), String> {
    let shared = super::agents(app).shared_with(reader).into_iter().filter(|l| app.get_webview(l).is_some()).collect::<Vec<_>>();
    let label = super::choose_target(&shared, target.as_deref()).map_err(|(_, why)| why)?;
    let webview = app.get_webview(&label).ok_or("that browser is closed.")?;
    let page = super::current_page(&webview).map_err(|(_, why)| why)?;
    let policy = crate::browser_agent_policy::load();
    if !crate::browser_agent_policy::is_trusted(&policy, &page) && !super::allowed_here(app, &label, &page) {
        return Err("it moved to another site. Take a snapshot to ask for it.".into());
    }
    // Checks the pause and an open page dialog again; the site is allowed, so it asks nothing.
    super::admit(app, reader, pane_name, Some(&label), crate::browser_agent_policy::Need::Read).await.map_err(|(_, why)| why)?;
    let rpc = app.try_state::<PageRpc>().map(|rpc| rpc.inner().clone()).ok_or("page replies are not set up.")?;
    let mut reply = page_call(&webview, &rpc, SNAPSHOT_BUDGET, |id| {
        let request = serde_json::to_string(id).unwrap_or_default();
        page_script(id, &format!("globalThis.__lotusInspect.buildSnapshot({request})"))
    })
    .await
    .map_err(|(_, why)| why)?;
    if let Some(fields) = reply.as_object_mut() {
        for key in ["id", "action", "requestId", "elements"] {
            fields.remove(key);
        }
    }
    Ok((page.to_string(), reply))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bad_step_is_refused_before_the_first_one_runs() {
        let click = json!({ "type": "click", "ref": "e1" });
        assert!(check(&[click.clone(), json!({ "type": "wait_for", "text": "Saved" })]).is_ok());
        assert!(check(&[]).is_err());
        assert!(check(&vec![click.clone(); MAX_STEPS + 1]).is_err());
        let why = check(&[click, json!({ "type": "evaluate", "text": "alert(1)" })]).unwrap_err();
        assert!(why.starts_with("Step 2:"), "{why}");
    }

    #[test]
    fn a_step_says_what_happened_and_nothing_of_the_page() {
        let went = line("click", &Ok(json!({ "ok": true, "error": null, "navigated": false, "note": "Moved.", "snapshot": { "text": "page" } })));
        assert_eq!(went, json!({ "type": "click", "ok": true, "note": "Moved." }));
        let failed = line("click", &Ok(json!({ "ok": false, "error": "The element is disabled." })));
        assert_eq!(failed, json!({ "type": "click", "ok": false, "error": "The element is disabled." }));
        let refused = line("type", &Err((StatusCode::FORBIDDEN, "The human denied.".into())));
        assert_eq!(refused["error"], "The human denied.");
    }
}
