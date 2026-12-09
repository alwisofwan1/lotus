//! Where the morning summary (#388) reads its three lists: open PRs waiting for the user's review
//! (every gh login, like LotusBot's GitHub reads), agents waiting for an answer (Chat threads, and
//! terminal panes in Code or on the canvas, #400), and Lotus tasks in review. Fixed rules only; the crate's `morning_summary` action decides what is new.

use std::sync::Arc;

use lotus_automation::github::GhCli;
use lotus_automation::morning_summary::{BriefItem, BriefSources, Gathered, MorningConfig, Opens, Section};
use lotus_automation::BoxFuture;
use serde_json::Value;
use tauri::{AppHandle, Manager};

pub struct HostBriefSources {
    pub app: AppHandle,
    pub gh: Arc<GhCli>,
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn now_secs() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or_default()
}

/// One PR search item as a brief item. `logins`: the gh logins it is waiting on, named when there
/// are several.
pub fn pr_item(item: &Value, logins: &[String], several: bool, now: i64) -> Option<BriefItem> {
    let repo = crate::github_tools::item_repo(item);
    let number = item.get("number").and_then(Value::as_u64)?;
    let created = text(item, "created_at");
    let author = item.get("user").map(|u| text(u, "login")).unwrap_or_default();
    let mut detail = format!("by {author}, opened {}", crate::github_tools::ago(now, &created));
    if item.get("draft").and_then(Value::as_bool) == Some(true) {
        detail.push_str(", draft");
    }
    if several {
        detail.push_str(&format!(", for {}", logins.join(", ")));
    }
    Some(BriefItem {
        key: format!("pr:{repo}#{number}"),
        section: Section::Review,
        label: format!("{repo}#{number}"),
        title: text(item, "title"),
        detail,
        since_ms: crate::github_tools::parse_time(&created).map(|s| s * 1000),
        open: Opens { kind: "url".into(), target: text(item, "html_url"), workspace: None },
    })
}

/// A chat that waits for the user. The key carries when it last changed, so the same chat waiting
/// on a later question is new again.
pub fn chat_item(thread: &crate::chat_runtime::ThreadRecord) -> Option<BriefItem> {
    if thread.status.as_deref() != Some("waiting") || thread.role.as_deref() == Some("lotusbot") {
        return None;
    }
    let folder = std::path::Path::new(&thread.cwd).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
    let title = thread.title.clone().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "Untitled chat".into());
    Some(BriefItem {
        key: format!("chat:{}@{}", thread.id, thread.updated_at),
        section: Section::Waiting,
        label: thread.agent_name.clone().filter(|n| !n.trim().is_empty()).unwrap_or_else(|| folder.clone()),
        title,
        detail: if folder.is_empty() { "waits for your answer".into() } else { format!("waits for your answer, in {folder}") },
        since_ms: Some(thread.updated_at),
        open: Opens { kind: "thread".into(), target: thread.id.clone(), workspace: None },
    })
}

/// A terminal pane (Code or canvas) whose agent waits for the user (#400): its hook said
/// `needs-input` at `at_ms`. The key carries that moment, so a later question is new again. Opens
/// the pane: `workspace` holds its surface (`codespace` or `canvas`).
pub fn pane_item(member: &crate::mcp_ipc::McpFleetMember, turn: &str, at_ms: u64) -> Option<BriefItem> {
    if !member.is_alive || turn != "needs-input" {
        return None;
    }
    let folder = std::path::Path::new(&member.cwd).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
    let place = match member.surface.as_deref() {
        Some("canvas") => "on the canvas".to_string(),
        _ if folder.is_empty() => "in Code".to_string(),
        _ => format!("in {folder}"),
    };
    let label = Some(member.display_name.trim()).filter(|n| !n.is_empty()).map(str::to_string).unwrap_or_else(|| folder.clone());
    Some(BriefItem {
        key: format!("pane:{}@{at_ms}", member.pane_id),
        section: Section::Waiting,
        label,
        title: member.headline.clone().filter(|h| !h.trim().is_empty()).unwrap_or_else(|| "Waiting at a prompt".into()),
        detail: format!("waits for your answer, {place}"),
        since_ms: Some(at_ms as i64),
        open: Opens { kind: "pane".into(), target: member.pane_id.clone(), workspace: member.surface.clone() },
    })
}

pub fn task_item(task: &crate::bridge_tasks::BridgeTask) -> BriefItem {
    BriefItem {
        key: format!("task:{}", task.id),
        section: Section::InReview,
        label: task.number.map(|n| format!("Task #{n}")).unwrap_or_else(|| "Task".into()),
        title: task.title.clone(),
        detail: "in review, ready for your check".into(),
        since_ms: Some(task.updated_at as i64),
        open: Opens { kind: "task".into(), target: task.id.clone(), workspace: Some(task.workspace_id.clone()) },
    }
}

/// Every workspace with a task file.
fn task_workspaces() -> Vec<String> {
    let Ok(dir) = crate::tasks_persist::tasks_dir() else { return Vec::new() };
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    entries
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().to_str().and_then(|n| n.strip_suffix(".json")).map(str::to_string))
        .collect()
}

impl BriefSources for HostBriefSources {
    fn gather(&self, config: &MorningConfig) -> BoxFuture<Gathered> {
        let config = config.clone();
        let app = self.app.clone();
        let gh = Arc::clone(&self.gh);
        Box::pin(async move {
            let mut out = Gathered::default();
            if config.prs {
                match crate::github_tools::logins(&crate::automation_host::list_gh_accounts()) {
                    Err(e) => out.failed.push(format!("PRs: {e}")),
                    Ok(logins) => {
                        let get = move |account: &str, path: String, paginate: bool| -> lotus_automation::BoxFuture<Result<String, String>> {
                            let (gh, account) = (Arc::clone(&gh), account.to_string());
                            Box::pin(async move { gh.read_for_review(&account, &path, paginate).await })
                        };
                        match crate::github_tools::review_requests(&get, &logins).await {
                            Err(e) => out.failed.push(format!("PRs: {e}")),
                            Ok((items, failed)) => {
                                let now = now_secs();
                                out.items.extend(items.iter().filter_map(|(item, by)| pr_item(item, by, logins.len() > 1, now)));
                                out.failed.extend(failed.into_iter().map(|f| format!("PRs as {f}")));
                            }
                        }
                    }
                }
            }
            if config.chats {
                match app.try_state::<crate::chat_runtime::ChatRuntime>() {
                    None => out.failed.push("chats: Chat is not running".into()),
                    Some(chat) => match chat.list_threads() {
                        Ok(threads) => out.items.extend(threads.iter().filter_map(chat_item)),
                        Err(e) => out.failed.push(format!("chats: {e}")),
                    },
                }
                // Terminal panes, from the fleet the windows push and the agents' own hooks (#400).
                // The hook's own timestamp keeps the key stable from one run to the next.
                if let Some(mcp) = app.try_state::<crate::McpIpcSharedState>() {
                    for member in mcp.fleet_snapshot() {
                        if let Some((turn, at_ms)) = mcp.pane_turn(&member.pane_id) {
                            out.items.extend(pane_item(&member, &turn, at_ms));
                        }
                    }
                }
            }
            if config.tasks {
                let filter = || crate::bridge_tasks::TaskListFilter { status: Some(crate::bridge_tasks::BridgeTaskStatus::InReview), assignee: None };
                for workspace in task_workspaces() {
                    match crate::bridge_tasks::list_tasks(&workspace, filter()) {
                        Ok(tasks) => out.items.extend(tasks.iter().map(task_item)),
                        Err(e) => out.failed.push(format!("tasks: {e}")),
                    }
                }
            }
            // What the user told earlier briefs (#402): hidden rows go, the rest guide the writer.
            let now_ms = now_secs() * 1000;
            let feedback = crate::brief_feedback::expire(&crate::chat_runtime::lotusbot_folder(), now_ms);
            let (items, notes) = crate::brief_feedback::apply(&feedback, std::mem::take(&mut out.items));
            out.items = items;
            out.notes = notes;
            out
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_pr_names_its_logins_only_when_there_are_several() {
        let item = json!({ "repository_url": "https://api.github.com/repos/acme/acme-web", "number": 4, "title": "Fix login",
            "user": { "login": "dev-two" }, "created_at": "2026-12-07T09:00:00Z", "html_url": "https://github.com/acme/acme-web/pull/4" });
        let now = crate::github_tools::parse_time("2026-12-09T09:00:00Z").unwrap();
        let one = pr_item(&item, &["dev-one".into()], false, now).unwrap();
        assert_eq!(one.key, "pr:acme/acme-web#4");
        assert_eq!(one.label, "acme/acme-web#4");
        assert_eq!(one.detail, "by dev-two, opened 2 days ago");
        assert_eq!(one.open.target, "https://github.com/acme/acme-web/pull/4");
        let two = pr_item(&item, &["dev-one".into(), "dev-three".into()], true, now).unwrap();
        assert!(two.detail.ends_with(", for dev-one, dev-three"), "{}", two.detail);
    }

    fn pane(alive: bool, surface: Option<&str>) -> crate::mcp_ipc::McpFleetMember {
        serde_json::from_value(json!({ "pane_id": "p1", "workspace_id": "w1", "cwd": "/work/acme-web", "provider": "claude",
            "display_name": "Lyra", "status": "running", "is_alive": alive, "headline": "Add the login page", "surface": surface }))
        .unwrap()
    }

    #[test]
    fn a_terminal_pane_waiting_at_a_prompt_is_an_agent_waiting() {
        let item = pane_item(&pane(true, Some("codespace")), "needs-input", 1_000).unwrap();
        assert_eq!(item.key, "pane:p1@1000", "the hook's moment: the same wait keeps its key");
        assert_eq!((item.label.as_str(), item.title.as_str()), ("Lyra", "Add the login page"));
        assert_eq!(item.detail, "waits for your answer, in acme-web");
        assert_eq!((item.open.kind.as_str(), item.open.target.as_str(), item.open.workspace.as_deref()), ("pane", "p1", Some("codespace")));
        assert_eq!(pane_item(&pane(true, Some("canvas")), "needs-input", 1_000).unwrap().detail, "waits for your answer, on the canvas");
        // Working, done, or a pane whose agent has exited: nothing waits.
        assert!(pane_item(&pane(true, None), "running", 1_000).is_none());
        assert!(pane_item(&pane(true, None), "idle", 1_000).is_none());
        assert!(pane_item(&pane(false, None), "needs-input", 1_000).is_none());
    }
}