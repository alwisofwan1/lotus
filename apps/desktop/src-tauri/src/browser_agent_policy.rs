//! What an agent may do in the browser of its Chat or Code workspace (audit step 7b).
//!
//! The human sets it once in Settings › Browser › Agents (`browser.agents` in the settings file):
//! what agents can do (nothing, read, read and act) and which sites they may do it on without a
//! question. Local dev sites are always trusted. Every other site asks once, in the browser bar.
//! Passwords, payments and files ask every time, on every site — see [`Sensitive`].
//!
//! Pure rules only, so every one of them is tested without a window.

use serde::Serialize;
use serde_json::Value;
use tauri::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Off,
    Read,
    Act,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Policy {
    pub mode: Mode,
    /// `host`, `host:port` or `*.domain`, lower case. The built-in local sites are not listed.
    pub trusted: Vec<String>,
}

impl Default for Policy {
    fn default() -> Self {
        Self { mode: Mode::Act, trusted: Vec::new() }
    }
}

/// Reads `browser.agents` from the settings file. A missing or odd value is the default.
pub fn policy_from_settings(settings: &Value) -> Policy {
    let agents = &settings["browser"]["agents"];
    let mode = match agents["can"].as_str() {
        Some("off") => Mode::Off,
        Some("read") => Mode::Read,
        _ => Mode::Act,
    };
    let mut trusted: Vec<String> = agents["trustedSites"]
        .as_array()
        .map(|sites| sites.iter().filter_map(Value::as_str).filter_map(normalize_site).collect())
        .unwrap_or_default();
    trusted.dedup();
    Policy { mode, trusted }
}

/// The policy in the settings file now. Read on each request, so a change applies to the next one.
pub fn load() -> Policy {
    policy_from_settings(&crate::settings::get_settings())
}

/// `https://Staging.Acme.dev/x` → `staging.acme.dev`; keeps a port and a leading `*.`.
pub fn normalize_site(raw: &str) -> Option<String> {
    let raw = raw.trim().to_ascii_lowercase();
    let raw = raw.split_once("://").map_or(raw.as_str(), |(_, rest)| rest);
    let site = raw.split(['/', '?', '#']).next()?.trim_end_matches('.');
    let (wild, host) = site.strip_prefix("*.").map_or((false, site), |rest| (true, rest));
    let valid = !host.is_empty()
        && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'));
    valid.then(|| if wild { format!("*.{host}") } else { host.to_string() })
}

/// `host` or `host:port` of a page, as Settings lists it. `None` for a page with no site.
pub fn site_of(url: &Url) -> Option<String> {
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    Some(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host,
    })
}

/// Your own machine and your local network names: always trusted, never listed.
pub fn is_local_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "0.0.0.0" | "::1" | "[::1]")
        || host.ends_with(".localhost")
        || host.ends_with(".local")
}

fn site_matches(pattern: &str, host: &str, port: Option<u16>) -> bool {
    let (pattern_host, pattern_port) = match pattern.rsplit_once(':') {
        Some((h, p)) if !h.contains(':') => match p.parse::<u16>() {
            Ok(p) => (h, Some(p)),
            Err(_) => (pattern, None),
        },
        _ => (pattern, None),
    };
    if pattern_port.is_some() && pattern_port != port {
        return false;
    }
    match pattern_host.strip_prefix("*.") {
        Some(domain) => host == domain || host.ends_with(&format!(".{domain}")),
        None => host == pattern_host,
    }
}

/// Whether `url` is a trusted site: local, or listed in Settings. A file the human opened from
/// outside the agent's folder is served from this machine too, but never trusted.
pub fn is_trusted(policy: &Policy, url: &Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") || crate::browser_preview::any_file::is_outside_page(url) {
        return false;
    }
    let Some(host) = url.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };
    is_local_host(&host) || policy.trusted.iter().any(|p| site_matches(p, &host, url.port_or_known_default()))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Need {
    Read,
    Act,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Gate {
    Allow,
    /// A site that is not trusted: ask the human once for it.
    AskSite,
    Refuse(&'static str),
}

pub const OFF: &str = "The human turned agents off in Settings › Browser. Ask in chat instead.";
pub const PAUSED: &str = "The human paused you in this browser, or took it over to do a step themselves. \
Do not retry. Say so in chat and end your turn; they hand it back when they are done.";
pub const READ_ONLY: &str = "Settings › Browser lets agents only read pages. Ask the human to do this step, \
or to set \"Agents can\" to \"Read and act\".";

/// The rule for one request, before any question. `allowed_here`: the human said "Allow here"
/// for the site the page is on now.
pub fn gate(mode: Mode, need: Need, trusted: bool, allowed_here: bool, paused: bool) -> Gate {
    match (mode, need) {
        (Mode::Off, _) => Gate::Refuse(OFF),
        _ if paused => Gate::Refuse(PAUSED),
        (Mode::Read, Need::Act) => Gate::Refuse(READ_ONLY),
        _ if trusted || allowed_here => Gate::Allow,
        _ => Gate::AskSite,
    }
}

/// Fields and actions that always ask, on every site. The page says which one it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Sensitive {
    Password,
    Payment,
    File,
}

impl Sensitive {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "password" => Some(Self::Password),
            "payment" => Some(Self::Payment),
            "file" => Some(Self::File),
            _ => None,
        }
    }

    pub fn why(self) -> &'static str {
        match self {
            Self::Password => "Password and code fields always ask, even on trusted sites.",
            Self::Payment => "Card and payment fields always ask, even on trusted sites.",
            Self::File => "Uploading and downloading files always asks, even on trusted sites.",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    #[test]
    fn settings_default_to_act_with_no_listed_sites() {
        assert_eq!(policy_from_settings(&json!({})), Policy::default());
        let set = policy_from_settings(&json!({ "browser": { "agents": {
            "can": "read", "trustedSites": ["https://Staging.Acme.dev/x", "*.acme.test", "", 3, "bad site"]
        } } }));
        assert_eq!(set.mode, Mode::Read);
        assert_eq!(set.trusted, vec!["staging.acme.dev", "*.acme.test"]);
        assert_eq!(policy_from_settings(&json!({ "browser": { "agents": { "can": "off" } } })).mode, Mode::Off);
    }

    #[test]
    fn local_sites_are_always_trusted() {
        let policy = Policy::default();
        for page in ["http://localhost:3000/", "http://127.0.0.1:8080/x", "http://app.localhost/", "http://printer.local/", "http://[::1]:3000/"] {
            assert!(is_trusted(&policy, &url(page)), "{page}");
        }
        assert!(!is_trusted(&policy, &url("https://github.com/acme/acme-web")));
        assert!(!is_trusted(&policy, &url("https://localhost.example.com/")));
        assert!(!is_trusted(&policy, &url("file:///tmp/a.html")));
        assert!(is_trusted(&policy, &url("http://127.0.0.1:9877/__local/0a1b/a.html")));
        assert!(!is_trusted(&policy, &url("http://127.0.0.1:9877/__local/out-0a1b/a.html")));
    }

    #[test]
    fn listed_sites_match_by_host_port_and_wildcard() {
        let policy = Policy { mode: Mode::Act, trusted: vec!["staging.acme.dev".into(), "*.acme.test".into(), "box.acme.io:8443".into()] };
        assert!(is_trusted(&policy, &url("https://staging.acme.dev/a")));
        assert!(!is_trusted(&policy, &url("https://prod.acme.dev/a")));
        assert!(is_trusted(&policy, &url("https://a.b.acme.test/")));
        assert!(is_trusted(&policy, &url("https://acme.test/")));
        assert!(!is_trusted(&policy, &url("https://evilacme.test/")));
        assert!(is_trusted(&policy, &url("https://box.acme.io:8443/")));
        assert!(!is_trusted(&policy, &url("https://box.acme.io/")));
    }

    #[test]
    fn site_names_for_settings() {
        assert_eq!(site_of(&url("https://Acme.dev/x")), Some("acme.dev".into()));
        assert_eq!(site_of(&url("http://acme.dev:8080/")), Some("acme.dev:8080".into()));
        assert_eq!(site_of(&url("about:blank")), None);
        assert_eq!(normalize_site("  *.Acme.dev/ "), Some("*.acme.dev".into()));
        assert_eq!(normalize_site("a b"), None);
    }

    #[test]
    fn the_gate() {
        use Gate::*;
        assert_eq!(gate(Mode::Off, Need::Read, true, true, false), Refuse(OFF));
        assert_eq!(gate(Mode::Act, Need::Read, true, false, true), Refuse(PAUSED));
        assert_eq!(gate(Mode::Read, Need::Act, true, false, false), Refuse(READ_ONLY));
        assert_eq!(gate(Mode::Read, Need::Read, true, false, false), Allow);
        assert_eq!(gate(Mode::Act, Need::Act, false, true, false), Allow);
        assert_eq!(gate(Mode::Act, Need::Act, false, false, false), AskSite);
        assert_eq!(gate(Mode::Read, Need::Read, false, false, false), AskSite);
    }
}
