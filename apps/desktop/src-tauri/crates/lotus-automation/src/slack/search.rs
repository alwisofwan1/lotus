//! `search.messages` as an inbox: one call finds mentions and DMs everywhere the user is, Slack
//! Connect included, without reading each channel. Scope `search:read` (user token).

use serde_json::Value;

use super::web::{ok_body, SlackWeb};

/// One search match.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FoundMessage {
    pub channel: String,
    /// Without the `#`; for a DM, the other person's id.
    pub channel_name: String,
    /// A one-to-one DM.
    pub im: bool,
    /// A group DM.
    pub group: bool,
    pub user: String,
    pub text: String,
    pub ts: String,
    /// The thread it replies in, from the permalink.
    pub thread_ts: Option<String>,
    pub permalink: String,
}

/// Who wrote a message (`users.info`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SlackPerson {
    pub name: String,
    pub bot: bool,
}

/// `search.messages` → the matches people wrote, in Slack's order.
pub fn parse_search(body: &str) -> Result<Vec<FoundMessage>, String> {
    let v = ok_body(body)?;
    let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
    Ok(v["messages"]["matches"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["bot_id"].as_str().is_none_or(str::is_empty) && m["subtype"].as_str() != Some("bot_message"))
        .filter_map(|m| {
            let channel = &m["channel"];
            let (id, user, ts) = (text(&channel["id"]), text(&m["user"]), text(&m["ts"]));
            if id.is_empty() || user.is_empty() || ts.is_empty() {
                return None;
            }
            let permalink = text(&m["permalink"]);
            let thread_ts = permalink
                .split_once('?')
                .and_then(|(_, query)| query.split('&').find_map(|kv| kv.strip_prefix("thread_ts=")))
                .map(str::to_string);
            Some(FoundMessage {
                im: channel["is_im"] == true || m["type"] == "im" || id.starts_with('D'),
                group: channel["is_mpim"] == true || m["type"] == "mpim",
                channel: id,
                channel_name: text(&channel["name"]),
                user,
                text: text(&m["text"]),
                ts,
                thread_ts,
                permalink,
            })
        })
        .collect())
}

pub fn parse_person(body: &str) -> Result<Option<SlackPerson>, String> {
    let bot = ok_body(body)?["user"]["is_bot"] == true;
    Ok(super::web::parse_user_name(body)?.map(|name| SlackPerson { name, bot }))
}

impl SlackWeb {
    /// The newest matches of `query`, newest first.
    pub async fn search(&self, query: &str) -> Result<Vec<FoundMessage>, String> {
        parse_search(&self.call("search.messages", &[("query", query), ("sort", "timestamp"), ("sort_dir", "desc"), ("count", "100")]).await?)
    }

    pub async fn person(&self, user: &str) -> Result<Option<SlackPerson>, String> {
        parse_person(&self.call("users.info", &[("user", user)]).await?)
    }
}
