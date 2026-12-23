//! `lotus_github_read_item` on a whole repo: its summary and README, a folder's list, or one file.
//! For a repo the user has no folder for yet; same GETs, same login order as a PR or issue read.

use base64::Engine as _;
use serde_json::Value;

use super::{cut, json, query_param, read_item, s, As};

const README_CHARS: usize = 8_000;
const FILE_CHARS: usize = 25_000;
const ENTRIES_SHOWN: usize = 300;

/// A repo, at a branch when one is named, and maybe a path in it.
#[derive(Debug, PartialEq, Eq)]
struct Target {
    owner: String,
    repo: String,
    branch: Option<String>,
    path: String,
}

/// What `reference` names when it is a repo, folder or file; None for a PR or issue, or anything else.
fn parse(reference: &str, path: Option<&str>) -> Option<Target> {
    let text = reference.trim().trim_end_matches('/');
    let plain = |part: &str| part.chars().any(|c| c != '.') && part.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    let url = text.strip_prefix("https://github.com/").or_else(|| text.strip_prefix("github.com/"));
    let (owner, repo, branch, in_url) = match url {
        Some(rest) => {
            let parts: Vec<&str> = rest.split(['?', '#']).next()?.split('/').collect();
            match parts.as_slice() {
                [owner, repo] => (*owner, *repo, None, String::new()),
                // A branch with a slash cannot be told from a folder here; owner/repo@branch can.
                [owner, repo, "tree" | "blob", branch, rest @ ..] => (*owner, *repo, Some(*branch), rest.join("/")),
                _ => return None,
            }
        }
        None => {
            if text.contains('#') {
                return None;
            }
            let (name, branch) = text.split_once('@').map_or((text, None), |(name, branch)| (name, Some(branch)));
            let (owner, repo) = name.split_once('/')?;
            (owner, repo, branch, String::new())
        }
    };
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    if !plain(owner) || !plain(repo) {
        return None;
    }
    let path = path.map(|p| p.trim().trim_matches('/')).filter(|p| !p.is_empty()).map_or(in_url, str::to_string);
    Some(Target { owner: owner.into(), repo: repo.into(), branch: branch.filter(|b| !b.is_empty()).map(str::to_string), path })
}

/// A PR, an issue or a repo, whichever `reference` names.
pub(super) async fn read_any(get: As<'_>, login: &str, reference: &str, path: Option<&str>, file: Option<&str>, now: i64) -> Result<String, String> {
    match parse(reference, path) {
        Some(target) => read_repo(get, login, &target).await,
        None => read_item(get, login, reference, file, now).await,
    }
}

/// Files that hold secrets by name: what LotusBot reads goes to the model (same rule as its Read).
fn is_secret(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    let example = ["example", "sample", "template", "dist"].iter().any(|e| name == format!(".env.{e}"));
    (name == ".env" || name.starts_with(".env.")) && !example
        || matches!(name.as_str(), ".mcp.json" | ".netrc" | ".npmrc" | ".pypirc" | ".git-credentials" | "key.properties" | "credentials" | "credentials.json")
        || [".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"].iter().any(|end| name.ends_with(end))
        || name.starts_with("id_") && !name.ends_with(".pub") && ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"].iter().any(|k| name.starts_with(k))
        || ["secret", "secrets"].iter().any(|stem| [".json", ".yml", ".yaml", ".toml", ".env"].iter().any(|end| name == format!("{stem}{end}")))
}

async fn read_repo(get: As<'_>, login: &str, target: &Target) -> Result<String, String> {
    let Target { owner, repo, branch, path } = target;
    let base = format!("/repos/{owner}/{repo}");
    let at = branch.as_deref().map(|b| format!("?ref={}", query_param(b))).unwrap_or_default();
    let on = branch.as_deref().map(|b| format!("@{b}")).unwrap_or_default();
    if is_secret(path) {
        return Err(format!("{path} is a file that holds secrets by its name; Lotus does not read it"));
    }
    if !path.is_empty() {
        // One step at a time, so a space or `#` in a name stays inside its step.
        let encoded = path.split('/').map(|step| query_param(step).replace('+', "%20")).collect::<Vec<_>>().join("/");
        let found = json(&get(format!("{base}/contents/{encoded}{at}"), false).await?, "a file or folder (it may be too large to read here)")?;
        let head = format!("GitHub as {login}: {owner}/{repo}{on} · {path}");
        return match &found {
            Value::Array(entries) => Ok(format!("{head}/\n{}", listing(entries))),
            file => Ok(format!("{head}\n```\n{}\n```", cut(&text_of(file)?, FILE_CHARS))),
        };
    }
    let about = json(&get(base.clone(), false).await?, "a repo")?;
    let entries = json(&get(format!("{base}/contents{at}"), false).await?, "the file list")?;
    // A repo without a README is fine; one that could not be read should not hide the rest.
    let readme = match get(format!("{base}/readme{at}"), false).await.and_then(|b| json(&b, "the README")).and_then(|f| text_of(&f)) {
        Ok(text) => cut(&text, README_CHARS),
        Err(_) => "(no README)".into(),
    };
    Ok(format!(
        "GitHub as {login}: {owner}/{repo}{on} · default branch {} · {} · {}\n{}\n\nTop files:\n{}\n\nREADME:\n{readme}",
        s(&about, "default_branch"),
        if about["private"] == true { "private" } else { "public" },
        about["language"].as_str().unwrap_or("no main language"),
        about["description"].as_str().unwrap_or("(no description)"),
        listing(entries.as_array().map(Vec::as_slice).unwrap_or_default()),
    ))
}

/// One line per entry, folders with a slash.
fn listing(entries: &[Value]) -> String {
    let mut lines: Vec<String> = entries.iter().take(ENTRIES_SHOWN).map(|e| format!("- {}{}", s(e, "name"), if s(e, "type") == "dir" { "/" } else { "" })).collect();
    if entries.len() > ENTRIES_SHOWN {
        lines.push(format!("[… {} more]", entries.len() - ENTRIES_SHOWN));
    }
    lines.join("\n")
}

/// The text of a contents reply (base64 with line breaks).
fn text_of(file: &Value) -> Result<String, String> {
    if s(file, "encoding") != "base64" {
        return Err(format!("{} is not a file Lotus can show (a submodule, or over 1 MB)", s(file, "path")));
    }
    let packed: String = s(file, "content").chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = base64::engine::general_purpose::STANDARD.decode(packed).map_err(|e| format!("GitHub sent a file Lotus could not read: {e}"))?;
    String::from_utf8(bytes).map_err(|_| format!("{} is not a text file", s(file, "path")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lotus_automation::BoxFuture;
    use serde_json::json;

    fn target(branch: Option<&str>, path: &str) -> Option<Target> {
        Some(Target { owner: "acme".into(), repo: "acme-web".into(), branch: branch.map(Into::into), path: path.into() })
    }

    fn file(text: &str) -> Value {
        json!({ "type": "file", "path": "f", "encoding": "base64", "content": format!("{}\n", base64::engine::general_purpose::STANDARD.encode(text)) })
    }

    fn github(path: String, _: bool) -> BoxFuture<Result<String, String>> {
        let reply = match path.as_str() {
            "/repos/acme/acme-web" => Ok(json!({ "default_branch": "main", "private": true, "language": "TypeScript", "description": "The shop" })),
            "/repos/acme/acme-web/contents" => Ok(json!([{ "name": "docs", "type": "dir" }, { "name": "TASKS.md", "type": "file" }])),
            "/repos/acme/acme-web/readme" => Ok(file("# Shop")),
            "/repos/acme/acme-web/contents/docs?ref=feature/seed" => Ok(json!([{ "name": "setup.md", "type": "file" }])),
            "/repos/acme/acme-web/contents/docs/set%20up.md" => Ok(file("Run the seed")),
            "/repos/acme/acme-web/issues/7" => Ok(json!({ "title": "Broken", "state": "open" })),
            _ => Err(format!("404 {path}")),
        };
        Box::pin(async move { reply.map(|v| v.to_string()) })
    }

    async fn read(reference: &str, path: Option<&str>) -> Result<String, String> {
        read_any(&github, "dev-one", reference, path, None, 0).await
    }

    #[test]
    fn a_reference_names_a_repo_only_when_it_is_no_pr_or_issue() {
        assert_eq!(parse("acme/acme-web", None), target(None, ""));
        assert_eq!(parse("https://github.com/acme/acme-web.git", Some("/docs/")), target(None, "docs"));
        assert_eq!(parse("acme/acme-web@feature/seed", None), target(Some("feature/seed"), ""));
        assert_eq!(parse("https://github.com/acme/acme-web/blob/main/docs/a.md#L3", None), target(Some("main"), "docs/a.md"));
        for other in ["acme/acme-web#7", "acme-web#7", "https://github.com/acme/acme-web/pull/7", "../..", "acme-web"] {
            assert_eq!(parse(other, None), None, "{other}");
        }
    }

    #[tokio::test]
    async fn a_repo_shows_its_summary_files_and_readme() {
        let text = read("acme/acme-web", None).await.unwrap();
        for part in ["GitHub as dev-one", "default branch main", "private", "The shop", "- docs/", "- TASKS.md", "# Shop"] {
            assert!(text.contains(part), "{part}: {text}");
        }
    }

    #[tokio::test]
    async fn a_path_shows_a_folder_or_a_file_at_the_branch() {
        assert!(read("acme/acme-web@feature/seed", Some("docs")).await.unwrap().contains("- setup.md"));
        assert!(read("acme/acme-web", Some("docs/set up.md")).await.unwrap().contains("Run the seed"));
        assert!(read("acme/acme-web", Some("nope")).await.unwrap_err().contains("404"));
    }

    #[tokio::test]
    async fn a_secret_file_is_never_fetched() {
        for path in [".env", "app/.env.local", "certs/server.pem", ".npmrc", "config/secrets.yml"] {
            assert!(read("acme/acme-web", Some(path)).await.unwrap_err().contains("secrets"), "{path}");
        }
        assert!(!is_secret(".env.example") && !is_secret("src/keys.ts") && !is_secret(""));
    }
}
