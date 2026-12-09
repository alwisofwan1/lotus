//! LotusBot's GitHub write tools (#391, ADR-0070 §11): comment, open an issue, ask for reviewers,
//! change labels and assignees, rerun failed checks, merge, close. Each is risky in the tool table, so
//! from LotusBot or a chat it started it runs only after a click on the approval card; the card is
//! made here from the same arguments the write then uses, and names the exact target, the exact
//! change and the gh login it runs as. Pushing code is not here: that stays with a project's chat.
//!
//! A write names its target in full (`owner/repo#12` or a URL), never a bare `repo#12`: the owner
//! lookup the reads do would choose the target after the click. The login is `as` when given (one
//! of gh's logins), else the active one, on the card and in the write alike.
//!
//! The logic takes a `Write` and a `Get`, so tests run against canned GitHub replies.

use serde_json::{json, Value};

use lotus_automation::BoxFuture;

use crate::github_tools::{parse_reference, Get};

/// One REST write as a login: `(login, method, path, body)` → the reply body.
pub type Write<'a> = &'a (dyn Fn(&str, &'static str, String, Option<Value>) -> BoxFuture<Result<String, String>> + Send + Sync);

pub const TOOLS: &[&str] = &[
    "lotus_github_comment",
    "lotus_github_create_issue",
    "lotus_github_request_reviewers",
    "lotus_github_labels",
    "lotus_github_assignees",
    "lotus_github_rerun_checks",
    "lotus_github_merge",
    "lotus_github_close",
];

pub fn is_write(tool: &str) -> bool {
    TOOLS.contains(&tool)
}

/// The longest comment or issue body the card shows; the write sends all of it.
const CARD_TEXT_CHARS: usize = 1_500;
/// GitHub's own limit for a comment or issue body.
const BODY_MAX: usize = 65_000;

/// What the approval card says.
#[derive(Debug, PartialEq, Eq)]
pub struct Card {
    pub title: String,
    pub target: String,
}

struct Item {
    owner: String,
    repo: String,
    number: u64,
}

impl Item {
    fn label(&self) -> String {
        format!("{}/{}#{}", self.owner, self.repo, self.number)
    }
    fn base(&self) -> String {
        format!("/repos/{}/{}", self.owner, self.repo)
    }
    fn url(&self) -> String {
        // GitHub sends /issues/N on to /pull/N for a PR.
        format!("https://github.com/{}/{}/issues/{}", self.owner, self.repo, self.number)
    }
}

fn item(args: &Value) -> Result<Item, String> {
    let text = args["ref"].as_str().ok_or("give `ref`: owner/repo#12 or a GitHub PR or issue URL")?;
    let reference = parse_reference(text)?;
    let owner = reference
        .owner
        .ok_or_else(|| format!("{text:?}: a write names its target in full, owner/repo#12 or a URL; find the owner with lotus_github_read_item"))?;
    Ok(Item { owner, repo: reference.repo, number: reference.number })
}

fn plain(part: &str) -> bool {
    !part.is_empty() && part.chars().any(|c| c != '.') && part.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn repo(args: &Value) -> Result<(String, String), String> {
    let text = args["repo"].as_str().map(str::trim).unwrap_or_default();
    match text.split_once('/') {
        Some((owner, repo)) if plain(owner) && plain(repo) => Ok((owner.to_string(), repo.to_string())),
        _ => Err(format!("{text:?}: give `repo` as owner/repo")),
    }
}

fn text<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    let value = args[key].as_str().map(str::trim).filter(|t| !t.is_empty()).ok_or_else(|| format!("give `{key}`"))?;
    if value.chars().count() > BODY_MAX {
        return Err(format!("`{key}` is longer than GitHub takes ({BODY_MAX} characters)"));
    }
    Ok(value)
}

fn names(args: &Value, key: &str) -> Vec<String> {
    args[key].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::trim).filter(|n| !n.is_empty()).map(str::to_string).collect()
}

fn logins_of(args: &Value, key: &str) -> Result<Vec<String>, String> {
    let list = names(args, key);
    match list.iter().find(|n| !is_login(n)) {
        Some(bad) => Err(format!("{bad:?} is not a GitHub login")),
        None => Ok(list),
    }
}

fn is_login(name: &str) -> bool {
    !name.is_empty() && name.len() <= 39 && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// The gh login a write runs as: `as` when it is one of gh's logins, else the active one.
pub fn login(args: &Value, logins: &[String]) -> Result<String, String> {
    match args["as"].as_str().map(str::trim).filter(|a| !a.is_empty()) {
        Some(chosen) if logins.iter().any(|l| l == chosen) => Ok(chosen.to_string()),
        Some(chosen) => Err(format!("{chosen:?} is not a gh login on this Mac; these are: {}", logins.join(", "))),
        None => logins.first().cloned().ok_or_else(|| "gh has no github.com login; run `gh auth login`".to_string()),
    }
}

fn shown(text: &str) -> String {
    let count = text.chars().count();
    if count <= CARD_TEXT_CHARS {
        return text.to_string();
    }
    let head: String = text.chars().take(CARD_TEXT_CHARS).collect();
    format!("{head}… ({} more characters)", count - CARD_TEXT_CHARS)
}

fn list(names: &[String]) -> String {
    names.join(", ")
}

/// The card for `tool`, or why its arguments cannot run. The write checks the same way.
pub fn card(tool: &str, args: &Value, logins: &[String]) -> Result<Card, String> {
    let login = login(args, logins)?;
    let card = |title: String, target: String| Ok(Card { title, target });
    match tool {
        "lotus_github_comment" => {
            let it = item(args)?;
            card(format!("Comment on {} as {login}", it.label()), shown(text(args, "body")?))
        }
        "lotus_github_create_issue" => {
            let (owner, name) = repo(args)?;
            let title = text(args, "title")?;
            let mut target = format!("Title: {title}");
            if let Some(body) = args["body"].as_str().map(str::trim).filter(|b| !b.is_empty()) {
                target.push_str(&format!("\n\n{}", shown(body)));
            }
            let labels = names(args, "labels");
            if !labels.is_empty() {
                target.push_str(&format!("\n\nLabels: {}", list(&labels)));
            }
            card(format!("Open an issue in {owner}/{name} as {login}"), target)
        }
        "lotus_github_request_reviewers" => {
            let it = item(args)?;
            let reviewers = logins_of(args, "reviewers")?;
            if reviewers.is_empty() {
                return Err("give `reviewers`: one or more GitHub logins".into());
            }
            card(format!("Ask {} to review {} as {login}", list(&reviewers), it.label()), it.label())
        }
        "lotus_github_labels" | "lotus_github_assignees" => {
            let it = item(args)?;
            let (add, remove) = if tool == "lotus_github_assignees" {
                (logins_of(args, "add")?, logins_of(args, "remove")?)
            } else {
                (names(args, "add"), names(args, "remove"))
            };
            if add.is_empty() && remove.is_empty() {
                return Err("give `add`, `remove` or both".into());
            }
            let what = if tool == "lotus_github_labels" { "labels" } else { "assignees" };
            let change: Vec<String> = add.iter().map(|n| format!("+ {n}")).chain(remove.iter().map(|n| format!("− {n}"))).collect();
            card(format!("Change {what} on {} as {login}", it.label()), change.join("\n"))
        }
        "lotus_github_rerun_checks" => {
            let it = item(args)?;
            card(format!("Rerun the failed checks on {} as {login}", it.label()), it.label())
        }
        "lotus_github_merge" => {
            let it = item(args)?;
            let method = merge_method(args)?;
            card(format!("Merge {} by {method} as {login}", it.label()), format!("{} · {method}", it.label()))
        }
        "lotus_github_close" => {
            let it = item(args)?;
            let reason = close_reason(args)?;
            let target = match reason {
                Some(r) => format!("{} · {}", it.label(), r.replace('_', " ")),
                None => it.label(),
            };
            card(format!("Close {} as {login}", it.label()), target)
        }
        other => Err(format!("{other} is not a GitHub write tool")),
    }
}

fn merge_method(args: &Value) -> Result<&str, String> {
    match args["method"].as_str() {
        Some(m @ ("merge" | "squash" | "rebase")) => Ok(m),
        _ => Err("give `method`: merge, squash or rebase (read the repo's choice with lotus_github_read_item first if unsure)".into()),
    }
}

fn close_reason(args: &Value) -> Result<Option<&str>, String> {
    match args["state_reason"].as_str() {
        None => Ok(None),
        Some(r @ ("completed" | "not_planned")) => Ok(Some(r)),
        Some(other) => Err(format!("{other:?}: `state_reason` is completed or not_planned")),
    }
}

/// A label name in a URL path.
fn path_part(text: &str) -> String {
    text.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.') { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

fn html_url(body: &str) -> Option<String> {
    serde_json::from_str::<Value>(body).ok()?["html_url"].as_str().map(str::to_string)
}

/// Runs an approved write. Checks its arguments as [`card`] did, so what runs is what the card said.
pub async fn write(write: Write<'_>, get: Get<'_>, logins: &[String], tool: &str, args: &Value) -> Result<String, String> {
    card(tool, args, logins)?;
    let login = login(args, logins)?;
    let as_login = |method: &'static str, path: String, body: Option<Value>| write(&login, method, path, body);
    match tool {
        "lotus_github_comment" => {
            let it = item(args)?;
            let reply = as_login("POST", format!("{}/issues/{}/comments", it.base(), it.number), Some(json!({ "body": text(args, "body")? }))).await?;
            Ok(format!("Commented on {} as {login}: {}", it.label(), html_url(&reply).unwrap_or_else(|| it.url())))
        }
        "lotus_github_create_issue" => {
            let (owner, name) = repo(args)?;
            let mut body = json!({ "title": text(args, "title")? });
            if let Some(text) = args["body"].as_str().map(str::trim).filter(|b| !b.is_empty()) {
                body["body"] = json!(text);
            }
            let labels = names(args, "labels");
            if !labels.is_empty() {
                body["labels"] = json!(labels);
            }
            let reply = as_login("POST", format!("/repos/{owner}/{name}/issues"), Some(body)).await?;
            Ok(format!("Opened an issue in {owner}/{name} as {login}: {}", html_url(&reply).unwrap_or_default()))
        }
        "lotus_github_request_reviewers" => {
            let it = item(args)?;
            let reviewers = logins_of(args, "reviewers")?;
            as_login("POST", format!("{}/pulls/{}/requested_reviewers", it.base(), it.number), Some(json!({ "reviewers": reviewers }))).await?;
            Ok(format!("Asked {} to review {} as {login}: {}", list(&reviewers), it.label(), it.url()))
        }
        "lotus_github_labels" => {
            let it = item(args)?;
            let (add, remove) = (names(args, "add"), names(args, "remove"));
            if !add.is_empty() {
                as_login("POST", format!("{}/issues/{}/labels", it.base(), it.number), Some(json!({ "labels": add }))).await?;
            }
            for name in &remove {
                as_login("DELETE", format!("{}/issues/{}/labels/{}", it.base(), it.number, path_part(name)), None).await?;
            }
            Ok(format!("Changed labels on {} as {login}: {}", it.label(), it.url()))
        }
        "lotus_github_assignees" => {
            let it = item(args)?;
            let (add, remove) = (logins_of(args, "add")?, logins_of(args, "remove")?);
            let path = format!("{}/issues/{}/assignees", it.base(), it.number);
            if !add.is_empty() {
                as_login("POST", path.clone(), Some(json!({ "assignees": add }))).await?;
            }
            if !remove.is_empty() {
                as_login("DELETE", path, Some(json!({ "assignees": remove }))).await?;
            }
            Ok(format!("Changed assignees on {} as {login}: {}", it.label(), it.url()))
        }
        "lotus_github_rerun_checks" => {
            let it = item(args)?;
            let pr: Value = serde_json::from_str(&get(&login, format!("{}/pulls/{}", it.base(), it.number), false).await?)
                .map_err(|e| format!("{}: the PR reply did not parse: {e}", it.label()))?;
            let sha = pr["head"]["sha"].as_str().ok_or_else(|| format!("{} is not a PR, or has no head commit", it.label()))?;
            let runs: Value = serde_json::from_str(&get(&login, format!("{}/actions/runs?head_sha={sha}&per_page=50", it.base()), false).await?)
                .map_err(|e| format!("the workflow runs reply did not parse: {e}"))?;
            let failed: Vec<(u64, String)> = runs["workflow_runs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|r| matches!(r["conclusion"].as_str(), Some("failure" | "timed_out" | "cancelled" | "startup_failure")))
                .filter_map(|r| Some((r["id"].as_u64()?, r["name"].as_str().unwrap_or("workflow").to_string())))
                .collect();
            if failed.is_empty() {
                return Ok(format!("{} has no failed workflow run on its head commit; nothing was rerun.", it.label()));
            }
            for (id, _) in &failed {
                as_login("POST", format!("{}/actions/runs/{id}/rerun-failed-jobs", it.base()), None).await?;
            }
            let names: Vec<String> = failed.into_iter().map(|(_, n)| n).collect();
            Ok(format!("Reran the failed jobs of {} on {} as {login}: {}/checks", list(&names), it.label(), it.url().replace("/issues/", "/pull/")))
        }
        "lotus_github_merge" => {
            let it = item(args)?;
            let method = merge_method(args)?;
            let reply = as_login("PUT", format!("{}/pulls/{}/merge", it.base(), it.number), Some(json!({ "merge_method": method }))).await?;
            let sha = serde_json::from_str::<Value>(&reply).ok().and_then(|v| v["sha"].as_str().map(|s| s.chars().take(7).collect::<String>()));
            Ok(format!(
                "Merged {} by {method} as {login}{}: {}",
                it.label(),
                sha.map(|s| format!(" ({s})")).unwrap_or_default(),
                it.url().replace("/issues/", "/pull/")
            ))
        }
        "lotus_github_close" => {
            let it = item(args)?;
            let mut body = json!({ "state": "closed" });
            if let Some(reason) = close_reason(args)? {
                body["state_reason"] = json!(reason);
            }
            let reply = as_login("PATCH", format!("{}/issues/{}", it.base(), it.number), Some(body)).await?;
            Ok(format!("Closed {} as {login}: {}", it.label(), html_url(&reply).unwrap_or_else(|| it.url())))
        }
        other => Err(format!("{other} is not a GitHub write tool")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    fn logins() -> Vec<String> {
        vec!["dev-one".into(), "dev-two".into()]
    }

    #[test]
    fn the_card_names_the_exact_target_change_and_login() {
        let c = card("lotus_github_comment", &json!({ "ref": "acme/acme-web#412", "body": "Looks good." }), &logins()).unwrap();
        assert_eq!(c, Card { title: "Comment on acme/acme-web#412 as dev-one".into(), target: "Looks good.".into() });

        let c = card("lotus_github_merge", &json!({ "ref": "https://github.com/acme/acme-web/pull/412", "method": "squash", "as": "dev-two" }), &logins()).unwrap();
        assert_eq!(c.title, "Merge acme/acme-web#412 by squash as dev-two");

        let c = card("lotus_github_labels", &json!({ "ref": "acme/acme-web#4", "add": ["bug"], "remove": ["needs triage"] }), &logins()).unwrap();
        assert_eq!(c.target, "+ bug\n− needs triage");

        let c = card("lotus_github_create_issue", &json!({ "repo": "acme/acme-api", "title": "Login fails", "body": "Steps…", "labels": ["bug"] }), &logins()).unwrap();
        assert_eq!(c.title, "Open an issue in acme/acme-api as dev-one");
        assert_eq!(c.target, "Title: Login fails\n\nSteps…\n\nLabels: bug");
    }

    #[test]
    fn a_write_that_does_not_name_its_target_exactly_never_reaches_a_card() {
        let bad = [
            ("lotus_github_comment", json!({ "ref": "acme-web#412", "body": "x" })),
            ("lotus_github_comment", json!({ "ref": "acme/acme-web#412" })),
            ("lotus_github_merge", json!({ "ref": "acme/acme-web#412" })),
            ("lotus_github_merge", json!({ "ref": "acme/acme-web#412", "method": "fast-forward" })),
            ("lotus_github_request_reviewers", json!({ "ref": "acme/acme-web#412", "reviewers": ["not a login"] })),
            ("lotus_github_labels", json!({ "ref": "acme/acme-web#412" })),
            ("lotus_github_close", json!({ "ref": "acme/acme-web#412", "state_reason": "duplicate" })),
            ("lotus_github_comment", json!({ "ref": "acme/acme-web#412", "body": "x", "as": "someone-else" })),
        ];
        for (tool, args) in bad {
            assert!(card(tool, &args, &logins()).is_err(), "{tool} {args}");
        }
    }

    #[test]
    fn a_long_comment_is_cut_on_the_card_only() {
        let body = "x".repeat(CARD_TEXT_CHARS + 20);
        let c = card("lotus_github_comment", &json!({ "ref": "acme/acme-web#1", "body": body }), &logins()).unwrap();
        assert!(c.target.ends_with("… (20 more characters)"));
    }

    type Calls = Arc<Mutex<Vec<(String, String, String, Option<Value>)>>>;

    async fn run(tool: &str, args: Value, replies: Vec<&'static str>, reads: Vec<&'static str>) -> (Result<String, String>, Calls) {
        let calls: Calls = Arc::default();
        let seen = Arc::clone(&calls);
        let replies = Arc::new(Mutex::new(replies));
        let reads = Arc::new(Mutex::new(reads));
        let write = move |login: &str, method: &'static str, path: String, body: Option<Value>| -> BoxFuture<Result<String, String>> {
            seen.lock().unwrap().push((login.to_string(), method.to_string(), path, body));
            let reply = replies.lock().unwrap().pop().unwrap_or("{}");
            Box::pin(async move { Ok(reply.to_string()) })
        };
        let get = move |_: &str, _: String, _: bool| -> BoxFuture<Result<String, String>> {
            let reply = reads.lock().unwrap().remove(0);
            Box::pin(async move { Ok(reply.to_string()) })
        };
        let result = super::write(&write, &get, &logins(), tool, &args).await;
        (result, calls)
    }

    #[tokio::test]
    async fn an_approved_write_makes_one_call_as_the_carded_login_and_returns_its_link() {
        let (out, calls) = run(
            "lotus_github_comment",
            json!({ "ref": "acme/acme-web#412", "body": "Looks good.", "as": "dev-two" }),
            vec![r#"{"html_url":"https://github.com/acme/acme-web/pull/412#issuecomment-9"}"#],
            vec![],
        )
        .await;
        assert_eq!(out.unwrap(), "Commented on acme/acme-web#412 as dev-two: https://github.com/acme/acme-web/pull/412#issuecomment-9");
        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0], ("dev-two".into(), "POST".into(), "/repos/acme/acme-web/issues/412/comments".into(), Some(json!({ "body": "Looks good." }))));
    }

    #[tokio::test]
    async fn merge_and_close_send_the_carded_method_and_reason() {
        let (out, calls) = run("lotus_github_merge", json!({ "ref": "acme/acme-web#412", "method": "squash" }), vec![r#"{"sha":"abcdef123","merged":true}"#], vec![]).await;
        assert_eq!(out.unwrap(), "Merged acme/acme-web#412 by squash as dev-one (abcdef1): https://github.com/acme/acme-web/pull/412");
        assert_eq!(calls.lock().unwrap()[0].3, Some(json!({ "merge_method": "squash" })));

        let (_, calls) = run("lotus_github_close", json!({ "ref": "acme/acme-web#9", "state_reason": "not_planned" }), vec![], vec![]).await;
        assert_eq!(calls.lock().unwrap()[0].1, "PATCH");
        assert_eq!(calls.lock().unwrap()[0].3, Some(json!({ "state": "closed", "state_reason": "not_planned" })));
    }

    #[tokio::test]
    async fn labels_add_in_one_call_and_remove_each_by_its_encoded_name() {
        let (_, calls) = run("lotus_github_labels", json!({ "ref": "acme/acme-web#4", "add": ["bug"], "remove": ["needs triage"] }), vec![], vec![]).await;
        let calls = calls.lock().unwrap();
        assert_eq!(calls[0].2, "/repos/acme/acme-web/issues/4/labels");
        assert_eq!((calls[1].1.as_str(), calls[1].2.as_str()), ("DELETE", "/repos/acme/acme-web/issues/4/labels/needs%20triage"));
    }

    #[tokio::test]
    async fn rerun_reruns_only_the_failed_workflow_runs_of_the_head_commit() {
        let (out, calls) = run(
            "lotus_github_rerun_checks",
            json!({ "ref": "acme/acme-web#412" }),
            vec![],
            vec![
                r#"{"head":{"sha":"abc"}}"#,
                r#"{"workflow_runs":[{"id":1,"name":"CI","conclusion":"failure"},{"id":2,"name":"Lint","conclusion":"success"}]}"#,
            ],
        )
        .await;
        assert_eq!(out.unwrap(), "Reran the failed jobs of CI on acme/acme-web#412 as dev-one: https://github.com/acme/acme-web/pull/412/checks");
        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].2, "/repos/acme/acme-web/actions/runs/1/rerun-failed-jobs");
    }

    #[tokio::test]
    async fn a_write_with_bad_arguments_calls_nothing() {
        let (out, calls) = run("lotus_github_merge", json!({ "ref": "acme/acme-web#412" }), vec![], vec![]).await;
        assert!(out.is_err());
        assert!(calls.lock().unwrap().is_empty());
    }
}
