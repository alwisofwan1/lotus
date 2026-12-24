//! What an errand can wait for on GitHub: a merge, finished checks, or a reply (ADR-0072).
//!
//! Read only, as every github.com login `gh` has; the first one that can read the item is used.
//! The logic takes a [`Get`], so its tests run on canned GitHub answers.

use std::sync::Arc;

use lotus_automation::github::GhCli;
use lotus_automation::watch::lookout::{iso, Happening, Lookout, News, Wait, WAIT_DAYS};
use lotus_automation::BoxFuture;
use serde_json::Value;

use crate::github_tools::{logins, parse_reference, parse_time, Get};

pub(super) const ID: &str = "github";
const DAY_MS: i64 = 24 * 60 * 60 * 1_000;
/// As much of a reply as a reminder quotes.
const REPLY_CHARS: usize = 240;
/// How a check ends when it did not pass.
const FAILED: &[&str] = &["failure", "timed_out", "cancelled", "action_required", "startup_failure"];

pub struct GitHubLookout {
    gh: Arc<GhCli>,
}

type Read = Box<dyn Fn(&str, String, bool) -> BoxFuture<Result<String, String>> + Send + Sync>;

impl GitHubLookout {
    pub fn new(gh: Arc<GhCli>) -> Self {
        Self { gh }
    }

    /// The wait for `happening` on `reference`, or why there is nothing to wait for.
    pub async fn wait(&self, reference: &str, happening: Happening, now_ms: i64) -> Result<Wait, String> {
        let logins = logins(&super::list_gh_accounts())?;
        plan(&*reader(&self.gh), &logins, reference, happening, now_ms).await
    }
}

fn reader(gh: &Arc<GhCli>) -> Read {
    let gh = Arc::clone(gh);
    Box::new(move |account, path, paginate| {
        let (gh, account) = (Arc::clone(&gh), account.to_string());
        Box::pin(async move { gh.read_for_review(&account, &path, paginate).await })
    })
}

impl Lookout for GitHubLookout {
    fn id(&self) -> &'static str {
        ID
    }

    fn look(&self, wait: &Wait, since_ms: i64) -> BoxFuture<Result<Option<News>, String>> {
        let (get, wait) = (reader(&self.gh), wait.clone());
        Box::pin(async move {
            let logins = logins(&super::list_gh_accounts())?;
            Item::open(&*get, &logins, &wait.target).await?.news(wait.happening, since_ms).await
        })
    }
}

async fn plan(get: Get<'_>, logins: &[String], reference: &str, happening: Happening, now_ms: i64) -> Result<Wait, String> {
    let item = Item::open(get, logins, reference).await?;
    if happening != Happening::Reply {
        if !item.is_pull() {
            return Err(format!("{} is an issue: it has no merge and no checks. You can wait for a reply", item.target));
        }
        // A closed pull request gets no merge, and finished checks are no news later.
        match item.news(happening, now_ms).await? {
            Some(News::Merged { by, .. }) => return Err(format!("{} is already merged, by {by}", item.target)),
            Some(News::Closed) => return Err(format!("{} is already closed without a merge", item.target)),
            Some(News::Checks { failed }) if failed.is_empty() => return Err(format!("the checks of {} already passed", item.target)),
            Some(News::Checks { failed }) => return Err(format!("the checks of {} already finished; failed: {}", item.target, failed.join(", "))),
            _ => {}
        }
    }
    Ok(Wait {
        source: ID.into(),
        happening,
        name: text(&item.body, "title").to_string(),
        link: text(&item.body, "html_url").to_string(),
        target: item.target,
        until_ms: now_ms + WAIT_DAYS * DAY_MS,
    })
}

/// One pull request or issue, as the login that can read it.
struct Item<'a> {
    get: Get<'a>,
    login: &'a str,
    logins: &'a [String],
    repo: String,
    number: u64,
    /// `owner/repo#12`.
    target: String,
    /// GitHub's issue object: pull requests have one too.
    body: Value,
}

impl<'a> Item<'a> {
    async fn open(get: Get<'a>, logins: &'a [String], reference: &str) -> Result<Self, String> {
        let parsed = parse_reference(reference)?;
        let owner = parsed
            .owner
            .ok_or_else(|| format!("{reference:?}: name it in full, owner/repo#12 or a URL; find the owner with lotus_github_read_item"))?;
        let repo = format!("{owner}/{}", parsed.repo);
        let mut failures = Vec::new();
        for login in logins {
            match read(get, login, format!("/repos/{repo}/issues/{}", parsed.number)).await {
                Ok(body) => return Ok(Self { get, login, logins, target: format!("{repo}#{}", parsed.number), repo, number: parsed.number, body }),
                Err(e) => failures.push(format!("{login}: {e}")),
            }
        }
        Err(failures.join("; "))
    }

    fn is_pull(&self) -> bool {
        self.body["pull_request"].is_object()
    }

    async fn read(&self, path: String) -> Result<Value, String> {
        read(self.get, self.login, format!("/repos/{}{path}", self.repo)).await
    }

    async fn news(&self, happening: Happening, since_ms: i64) -> Result<Option<News>, String> {
        if happening == Happening::Reply {
            return self.reply(since_ms).await;
        }
        let pull = self.read(format!("/pulls/{}", self.number)).await?;
        let head = text(&pull["head"], "sha");
        if pull["merged"] == true {
            // The merge is the news: checks that cannot be read only leave their sentence out.
            let checks = self.checks(head).await.unwrap_or_default().map(|failed| failed.is_empty());
            return Ok(Some(News::Merged { by: text(&pull["merged_by"], "login").to_string(), checks }));
        }
        if text(&pull, "state") == "closed" {
            return Ok(Some(News::Closed));
        }
        if happening == Happening::Merged {
            return Ok(None);
        }
        Ok(self.checks(head).await?.map(|failed| News::Checks { failed }))
    }

    /// The names of the checks that failed on `sha`, once all have finished; `None` before that,
    /// or when there are none.
    async fn checks(&self, sha: &str) -> Result<Option<Vec<String>>, String> {
        let runs = self.read(format!("/commits/{sha}/check-runs?per_page=100")).await?;
        let statuses = self.read(format!("/commits/{sha}/status?per_page=100")).await?;
        let (runs, statuses) = (list(&runs["check_runs"]), list(&statuses["statuses"]));
        let running = runs.iter().any(|r| text(r, "status") != "completed") || statuses.iter().any(|s| text(s, "state") == "pending");
        if running || (runs.is_empty() && statuses.is_empty()) {
            return Ok(None);
        }
        let failed_runs = runs.iter().filter(|r| FAILED.contains(&text(r, "conclusion"))).map(|r| text(r, "name"));
        let failed_statuses = statuses.iter().filter(|s| matches!(text(s, "state"), "failure" | "error")).map(|s| text(s, "context"));
        Ok(Some(failed_runs.chain(failed_statuses).map(str::to_string).collect()))
    }

    /// The newest thing another person wrote since `since_ms`: a comment, a review or a line comment.
    async fn reply(&self, since_ms: i64) -> Result<Option<News>, String> {
        let (n, since) = (self.number, iso(since_ms));
        let mut places = vec![(format!("/issues/{n}/comments?per_page=100&since={since}"), "created_at")];
        if self.is_pull() {
            places.push((format!("/pulls/{n}/comments?per_page=100&since={since}"), "created_at"));
            // Oldest first and without `since`: a pull request with more than 100 reviews misses the newest.
            places.push((format!("/pulls/{n}/reviews?per_page=100"), "submitted_at"));
        }
        let mut newest: Option<(i64, News)> = None;
        for (path, time) in places {
            for found in list(&self.read(path).await?) {
                let login = text(&found["user"], "login");
                let at = parse_time(text(found, time)).unwrap_or_default();
                let mine = self.logins.iter().any(|l| l.eq_ignore_ascii_case(login));
                let said = said(found);
                if mine || login.is_empty() || text(&found["user"], "type") == "Bot" || at * 1_000 < since_ms || said.is_empty() {
                    continue;
                }
                if newest.as_ref().is_none_or(|(before, _)| at > *before) {
                    newest = Some((at, News::Reply { person: login.to_string(), text: said }));
                }
            }
        }
        Ok(newest.map(|(_, news)| news))
    }
}

/// What a comment or review says; a review without words says its verdict. The empty review that
/// GitHub makes around line comments says nothing.
fn said(found: &Value) -> String {
    let body = text(found, "body").split_whitespace().collect::<Vec<_>>().join(" ");
    if body.is_empty() {
        return match text(found, "state") {
            "APPROVED" => "Approved".into(),
            "CHANGES_REQUESTED" => "Changes requested".into(),
            _ => String::new(),
        };
    }
    match body.char_indices().nth(REPLY_CHARS) {
        Some((end, _)) => format!("{}…", body[..end].trim_end()),
        None => body,
    }
}

async fn read(get: Get<'_>, login: &str, path: String) -> Result<Value, String> {
    let body = get(login, path, false).await?;
    serde_json::from_str(&body).map_err(|e| format!("GitHub's answer could not be read: {e}"))
}

fn text<'v>(value: &'v Value, key: &str) -> &'v str {
    value[key].as_str().unwrap_or_default()
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SINCE: i64 = 1_767_000_000_000; // 2025-12-29T09:20:00Z

    /// GitHub with only these answers; a path is matched by what it starts with, the longest first.
    fn github(answers: &[(&str, Value)]) -> Read {
        let mut answers: Vec<(String, String)> = answers.iter().map(|(p, v)| (format!("/repos/acme/acme-web{p}"), v.to_string())).collect();
        answers.sort_by_key(|(p, _)| std::cmp::Reverse(p.len()));
        Box::new(move |_, path, _| {
            let found = answers.iter().find(|(p, _)| path.starts_with(p)).map(|(_, v)| v.clone());
            Box::pin(async move { found.ok_or_else(|| format!("404 {path}")) })
        })
    }

    fn issue() -> (&'static str, Value) {
        ("/issues/412", json!({ "title": "Faster sync", "html_url": "https://github.com/acme/acme-web/pull/412", "pull_request": {} }))
    }

    async fn look(answers: &[(&str, Value)], happening: Happening) -> Result<Option<News>, String> {
        let (get, me) = (github(answers), ["me".to_string()]);
        let item = Item::open(&*get, &me, "acme/acme-web#412").await?;
        item.news(happening, SINCE).await
    }

    async fn wait(answers: &[(&str, Value)], happening: Happening) -> Result<Wait, String> {
        plan(&*github(answers), &["me".to_string()], "https://github.com/acme/acme-web/pull/412", happening, SINCE).await
    }

    fn pull(more: Value) -> (&'static str, Value) {
        let mut pull = json!({ "merged": false, "state": "open", "head": { "sha": "abc" } });
        pull.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        ("/pulls/412", pull)
    }

    #[tokio::test]
    async fn a_merge_is_told_with_who_did_it_and_how_the_checks_ended() {
        let open = [issue(), pull(json!({}))];
        assert_eq!(look(&open, Happening::Merged).await, Ok(None));
        let planned = wait(&open, Happening::Merged).await.unwrap();
        assert_eq!((planned.target.as_str(), planned.name.as_str()), ("acme/acme-web#412", "Faster sync"));
        assert_eq!(planned.until_ms, SINCE + 14 * DAY_MS);

        let merged = [
            issue(),
            pull(json!({ "merged": true, "state": "closed", "merged_by": { "login": "octo" } })),
            ("/commits/abc/check-runs", json!({ "check_runs": [{ "status": "completed", "conclusion": "success", "name": "test" }] })),
            ("/commits/abc/status", json!({ "statuses": [] })),
        ];
        assert_eq!(look(&merged, Happening::Merged).await, Ok(Some(News::Merged { by: "octo".into(), checks: Some(true) })));
        assert!(wait(&merged, Happening::Merged).await.unwrap_err().contains("already merged, by octo"));
        // Without the checks the merge is still told.
        assert_eq!(look(&merged[..2], Happening::Merged).await, Ok(Some(News::Merged { by: "octo".into(), checks: None })));

        let closed = [issue(), pull(json!({ "state": "closed" }))];
        assert_eq!(look(&closed, Happening::Merged).await, Ok(Some(News::Closed)));
    }

    #[tokio::test]
    async fn checks_are_told_when_the_last_one_ends() {
        let checks = |status: &str, state: &str| {
            [
                issue(),
                pull(json!({})),
                ("/commits/abc/check-runs", json!({ "check_runs": [
                    { "status": "completed", "conclusion": "failure", "name": "lint" },
                    { "status": status, "conclusion": "success", "name": "test" },
                ] })),
                ("/commits/abc/status", json!({ "statuses": [{ "state": state, "context": "deploy" }] })),
            ]
        };
        assert_eq!(look(&checks("in_progress", "success"), Happening::Checks).await, Ok(None));
        assert_eq!(look(&checks("completed", "pending"), Happening::Checks).await, Ok(None));
        assert_eq!(look(&checks("completed", "error"), Happening::Checks).await, Ok(Some(News::Checks { failed: vec!["lint".into(), "deploy".into()] })));
        assert!(wait(&checks("completed", "success"), Happening::Checks).await.unwrap_err().contains("failed: lint"));
    }

    #[tokio::test]
    async fn a_reply_is_the_newest_one_by_another_person() {
        let by = |login: &str, kind: &str, at: &str, body: &str| json!({ "user": { "login": login, "type": kind }, "created_at": at, "submitted_at": at, "body": body });
        let mut answers = vec![
            issue(),
            ("/issues/412/comments", json!([
                by("octo", "User", "2025-12-29T08:00:00Z", "before"),
                by("octo", "User", "2025-12-29T10:00:00Z", "Looks\n good"),
                by("Me", "User", "2025-12-29T11:00:00Z", "mine"),
                by("ci[bot]", "Bot", "2025-12-29T12:00:00Z", "preview"),
            ])),
            ("/pulls/412/comments", json!([])),
            ("/pulls/412/reviews", json!([by("hubot", "User", "2025-12-29T13:00:00Z", "")])),
        ];
        let reply = |person: &str, text: &str| Ok(Some(News::Reply { person: person.into(), text: text.into() }));
        assert_eq!(look(&answers, Happening::Reply).await, reply("octo", "Looks good"));
        let mut approved = by("hubot", "User", "2025-12-29T13:00:00Z", "");
        approved["state"] = json!("APPROVED");
        answers[3].1 = json!([approved]);
        assert_eq!(look(&answers, Happening::Reply).await, reply("hubot", "Approved"));
    }

    #[tokio::test]
    async fn an_issue_can_only_wait_for_a_reply() {
        let answers = [("/issues/412", json!({ "title": "Slow", "html_url": "https://github.com/acme/acme-web/issues/412" }))];
        assert!(wait(&answers, Happening::Merged).await.unwrap_err().contains("is an issue"));
        assert!(wait(&answers, Happening::Reply).await.is_ok());
        let nobody = plan(&*github(&[]), &["me".to_string()], "acme-web#412", Happening::Reply, SINCE).await;
        assert!(nobody.unwrap_err().contains("in full"));
    }
}
