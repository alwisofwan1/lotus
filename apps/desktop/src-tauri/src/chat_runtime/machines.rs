//! LotusBot on the user's SSH machines (#396). `lotus_chat_machines` lists each machine with the
//! projects its Lotus Host holds; `lotus_chat_delegate` with `machine` starts the child there, as a
//! remote thread the New Chat folder picker would make, so the host's gate (#395, #398) holds its risky
//! commands for the desktop card.

use std::time::Duration;

use serde_json::{json, Value};

use super::lotusbot::Kind;
use super::store::RemoteMachine;
use super::ChatRuntime;
use crate::cli_tools::SshToolTarget;
use crate::ssh_config::SshConfigHost;

/// One machine's project list; a machine behind an expired sign-in would otherwise hold the tool
/// for ssh's own 35 s budget.
pub(crate) const LIST_TIMEOUT: Duration = Duration::from_secs(20);

const GIT_HOSTS: &[&str] = &["bitbucket.org", "github.com", "gitlab.com", "ssh.github.com"];

/// The `~/.ssh/config` hosts that are machines with a shell, as the New Chat picker shows them:
/// a `git@github.com` alias is for Git only (`getSshTargetCapability` in ssh-targets.ts).
pub(super) fn shell_hosts(hosts: Vec<SshConfigHost>) -> Vec<SshConfigHost> {
    hosts
        .into_iter()
        .filter(|h| {
            let hostname = h.hostname.as_deref().unwrap_or("").to_lowercase();
            let alias = h.alias.to_lowercase();
            let git_alias = alias
                .split(['-', '_', '.'])
                .any(|w| matches!(w, "github" | "gitlab" | "bitbucket"));
            let git = h.user.as_deref().is_some_and(|u| u.eq_ignore_ascii_case("git"))
                && (GIT_HOSTS.contains(&hostname.as_str()) || git_alias);
            !git
        })
        .collect()
}

/// The checks that need no machine: only LotusBot picks one. Whether the host can gate the runner
/// is probed at spawn; its worktree and verifier git runs on the host (#397).
pub(super) fn check_remote_child(parent: Option<Kind>, cwd: Option<&str>) -> Result<String, String> {
    if parent != Some(Kind::Bot) {
        return Err("only LotusBot delegates to another machine: leave machine out".into());
    }
    match cwd.map(str::trim).filter(|c| !c.is_empty()) {
        Some(cwd) if cwd.starts_with('/') => Ok(match cwd.trim_end_matches('/') {
            "" => "/".to_string(),
            path => path.to_string(),
        }),
        Some(cwd) => Err(format!("{cwd} is not an absolute path on that machine")),
        None => Err("pass cwd, the project's absolute path on that machine (see lotus_chat_machines)".into()),
    }
}

/// The id of the host's project at `path`, from `GET /api/projects`.
pub(super) fn project_at(list: &Value, path: &str) -> Option<String> {
    let projects = list.as_array().or_else(|| list["projects"].as_array())?;
    projects
        .iter()
        .find(|p| p["path"].as_str().map(|p| p.trim_end_matches('/')) == Some(path.trim_end_matches('/')))
        .and_then(|p| p["id"].as_str())
        .map(str::to_string)
}

fn target(host: &SshConfigHost) -> SshToolTarget {
    SshToolTarget { host: host.alias.clone(), user: host.user.clone(), port: host.port }
}

fn known_hosts() -> Result<Vec<SshConfigHost>, String> {
    crate::ssh_config::list_ssh_hosts().map(shell_hosts).map_err(|e| e.to_string())
}

impl ChatRuntime {
    fn host_links(&self) -> Result<std::sync::Arc<crate::remote_host_link::HostLinks>, String> {
        self.inner.remote.lock().links.clone().ok_or_else(|| "SSH machines are not ready yet".to_string())
    }

    /// `lotus_chat_machines`: every SSH machine, with its Lotus Host's projects or why they could not be read.
    pub async fn machines(&self) -> Result<Value, String> {
        let links = self.host_links()?;
        let hosts = known_hosts()?;
        // Read at once, so one slow machine costs its own wait only.
        let reads: Vec<_> = hosts
            .iter()
            .map(|h| {
                let (links, t) = (links.clone(), target(h));
                tokio::spawn(async move { tokio::time::timeout(LIST_TIMEOUT, links.get(&t, "/api/projects")).await })
            })
            .collect();
        let mut answers = Vec::new();
        for read in reads {
            answers.push(read.await.map_err(|e| e.to_string())?);
        }
        let machines = hosts
            .iter()
            .zip(answers)
            .map(|(h, answer)| match answer {
                Ok(Ok((200, list))) => {
                    let projects = list.as_array().or_else(|| list["projects"].as_array()).cloned().unwrap_or_default();
                    let projects: Vec<Value> = projects.iter().map(|p| json!({ "name": p["name"], "path": p["path"] })).collect();
                    json!({ "machine": h.alias, "projects": projects })
                }
                Ok(Ok((status, body))) => json!({ "machine": h.alias, "error": format!("its Lotus Host answered {status}: {body}") }),
                Ok(Err(e)) => json!({ "machine": h.alias, "error": e.to_string() }),
                Err(_) => json!({ "machine": h.alias, "error": "no answer in 20 s (asleep, or its sign-in expired: open it once from New Chat)" }),
            })
            .collect::<Vec<_>>();
        Ok(json!({ "machines": machines }))
    }

    /// The remote thread's machine for `alias` and `cwd`; a folder the host does not hold yet becomes
    /// one of its projects, as the New Chat picker does.
    pub(super) async fn machine_for(&self, alias: &str, cwd: &str) -> Result<RemoteMachine, String> {
        let hosts = known_hosts()?;
        let host = hosts.iter().find(|h| h.alias == alias).ok_or_else(|| {
            let names: Vec<&str> = hosts.iter().map(|h| h.alias.as_str()).collect();
            format!("no SSH machine {alias:?}; the machines are: {}", names.join(", "))
        })?;
        let (links, t) = (self.host_links()?, target(host));
        let (status, list) = links.get(&t, "/api/projects").await.map_err(|e| format!("{alias}: {e}"))?;
        if status != 200 {
            return Err(format!("{alias}'s Lotus Host answered {status}: {list}"));
        }
        let workspace_id = match project_at(&list, cwd) {
            Some(id) => id,
            None => match links.post(&t, "/api/projects", &json!({ "path": cwd })).await.map_err(|e| format!("{alias}: {e}"))? {
                (201, project, _) => project["id"].as_str().ok_or("the host made a project without an id")?.to_string(),
                (status, body, _) => {
                    return Err(format!("{alias}'s Lotus Host refused {cwd}: {}", body["error"].as_str().map_or(format!("{status}"), str::to_string)))
                }
            },
        };
        Ok(RemoteMachine { host: t.host, user: t.user, port: t.port, workspace_id, pane_id: None, cursor: None })
    }

    /// `POST /v1/chat-git/<op>` on the machine's Lotus Host: a child there has its worktree, commits
    /// and merge there (#397).
    pub(super) async fn host_git(&self, machine: &RemoteMachine, op: &str, body: Value) -> Result<Value, String> {
        let links = self.host_links()?;
        let path = format!("/v1/chat-git/{op}");
        let (status, answer, _) = links.post(&machine.target(), &path, &body).await.map_err(|e| format!("{}: {e}", machine.host))?;
        match status {
            200..=299 => Ok(answer),
            // The router's own 404: the host predates chat worktrees.
            404 if answer["error"] == "Not Found" => {
                Err(format!("{}'s Lotus Host is too old for worktree and verify: update lotus-host there", machine.host))
            }
            _ => Err(answer["error"].as_str().map(str::to_string).unwrap_or_else(|| format!("{}'s Lotus Host answered {status}", machine.host))),
        }
    }

    /// The host's own worktree and branch for a child, from `repo`'s HEAD: (path, branch, base).
    pub(super) async fn host_worktree(&self, machine: &RemoteMachine, repo: &str, title: &str) -> Result<(String, String, String), String> {
        let made = self.host_git(machine, "worktree", json!({ "repo": repo, "title": title })).await?;
        let field = |k: &str| made[k].as_str().map(str::to_string).ok_or_else(|| format!("{}'s worktree answer has no {k}", machine.host));
        Ok((field("path")?, field("branch")?, field("base")?))
    }

    /// A deleted chat's worktree on its machine goes when that loses nothing, as `reap_worktrees` does here.
    pub(super) async fn reap_host_worktree(&self, machine: &RemoteMachine, cwd: &str) {
        match self.host_git(machine, "reap", json!({ "cwd": cwd })).await {
            Ok(answer) if answer["removed"] == true => eprintln!("[chat-runtime] removed unused worktree {}:{cwd}", machine.host),
            Ok(answer) => eprintln!("[chat-runtime] kept worktree {}:{cwd}: {}", machine.host, answer["kept"]),
            Err(error) => eprintln!("[chat-runtime] worktree {}:{cwd} not reaped: {error}", machine.host),
        }
    }

    /// What a child on a machine did on its worktree branch; None when it has no chat worktree there.
    pub(super) async fn host_delegated(&self, machine: &RemoteMachine, cwd: &str) -> Option<super::changes::Delegated> {
        if !cwd.contains("/chat-worktrees/") {
            return None; // not one: spare the round trip the host would refuse
        }
        let answer = self.host_git(machine, "delegated", json!({ "cwd": cwd })).await.ok()?;
        serde_json::from_value(answer).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host(alias: &str, hostname: Option<&str>, user: Option<&str>) -> SshConfigHost {
        SshConfigHost { alias: alias.into(), hostname: hostname.map(Into::into), user: user.map(Into::into), port: None, access_hostname: None }
    }

    #[test]
    fn git_only_aliases_are_not_machines() {
        let kept = shell_hosts(vec![
            host("vps", Some("10.0.0.2"), Some("dana")),
            host("github.com", Some("github.com"), Some("git")),
            host("work-github", Some("ssh.example.com"), Some("git")),
            host("gitbox", Some("10.0.0.3"), Some("git")),
        ]);
        let names: Vec<&str> = kept.iter().map(|h| h.alias.as_str()).collect();
        assert_eq!(names, ["vps", "gitbox"]);
    }

    #[test]
    fn only_lotusbot_sends_a_child_to_a_machine() {
        assert_eq!(check_remote_child(Some(Kind::Bot), Some("/home/dana/app/")).unwrap(), "/home/dana/app");
        assert!(check_remote_child(Some(Kind::Descendant), Some("/x")).unwrap_err().contains("only LotusBot"));
        assert!(check_remote_child(None, Some("/x")).is_err());
        assert!(check_remote_child(Some(Kind::Bot), Some("app")).unwrap_err().contains("absolute"));
        assert!(check_remote_child(Some(Kind::Bot), None).unwrap_err().contains("lotus_chat_machines"));
    }

    #[test]
    fn a_project_is_found_by_its_path() {
        let list = json!([{ "id": "p1", "name": "app", "path": "/home/dana/app" }, { "id": "p2", "name": "web", "path": "/srv/web/" }]);
        assert_eq!(project_at(&list, "/home/dana/app").as_deref(), Some("p1"));
        assert_eq!(project_at(&list, "/srv/web").as_deref(), Some("p2"));
        assert_eq!(project_at(&json!({ "projects": list }), "/srv/web").as_deref(), Some("p2"));
        assert_eq!(project_at(&list, "/home/dana"), None);
    }
}
