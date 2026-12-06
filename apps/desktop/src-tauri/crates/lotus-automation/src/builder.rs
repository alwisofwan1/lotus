//! Building an automation by saying it, inside the Automations surface (automations redesign › 08).
//!
//! The user describes what should happen; an agent asks what it still needs, one question at a
//! time with quick replies, and fills in the automation as it goes. It holds no tools and saves
//! nothing: each turn it replies with what to say and its best `proposal` so far — the same JSON
//! the `lotus_automation_create` tool takes — and the surface draws that as the automation's
//! sentence. Only the user's Turn on, or Save keep off, writes it (see [`crate::authoring`]).
//!
//! One agent process lives for the whole build and keeps the conversation itself (the user chose
//! this, 2026-12-05): its first turn is [`turn_prompt`] — the guide, the options and what was said
//! so far — and every later turn only [`follow_prompt`]. Should the process die, the next turn
//! starts a new one with [`turn_prompt`] again, so nothing said is lost. Nothing is kept on disk.

use serde::Serialize;
use serde_json::{json, Value};

/// The longest thing the user may type in one message, and the agent may say in one turn.
pub const BUILD_MESSAGE_CHARS: usize = 2_000;
pub const BUILD_SAY_CHARS: usize = 1_200;
/// Quick replies offered with a question, and how long each may be.
pub const BUILD_REPLIES: usize = 4;
pub const BUILD_REPLY_CHARS: usize = 60;
/// A build's name, as the agent suggests it.
pub const BUILD_NAME_CHARS: usize = 80;
/// Messages kept in a turn's prompt; older ones are summarized by the proposal itself.
pub const BUILD_HISTORY: usize = 24;

/// Who said a message in a build's conversation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Speaker {
    User,
    Agent,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildMessage {
    pub from: Speaker,
    pub text: String,
    /// Quick replies offered with an agent's question; empty for the user.
    pub replies: Vec<String>,
}

impl BuildMessage {
    pub fn user(text: &str) -> Self {
        Self {
            from: Speaker::User,
            text: text.trim().to_string(),
            replies: vec![],
        }
    }
}

/// One agent turn, checked against the build's limits.
#[derive(Debug, Clone, PartialEq)]
pub struct BuildReply {
    pub say: String,
    pub replies: Vec<String>,
    /// The automation so far, as `lotus_automation_create` takes it. `None`: no change.
    pub proposal: Option<Value>,
    pub name: Option<String>,
    /// The agent thinks nothing is left to ask.
    pub ready: bool,
}

/// What every turn must reply with.
pub fn reply_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["say"],
        "properties": {
            "say": { "type": "string", "minLength": 1, "maxLength": BUILD_SAY_CHARS },
            "replies": {
                "type": "array",
                "maxItems": BUILD_REPLIES,
                "items": { "type": "string", "minLength": 1, "maxLength": BUILD_REPLY_CHARS }
            },
            "proposal": { "type": "object" },
            "name": { "type": "string", "minLength": 1, "maxLength": BUILD_NAME_CHARS },
            "ready": { "type": "boolean" }
        }
    })
}

/// Checks a turn's reply. The schema already bounds it; this keeps a runner that does not enforce
/// the schema from putting anything else on screen.
pub fn parse_reply(reply: &Value) -> Result<BuildReply, String> {
    let say = reply["say"].as_str().map(str::trim).unwrap_or_default();
    if say.is_empty() || say.chars().count() > BUILD_SAY_CHARS {
        return Err(format!("say needs 1 to {BUILD_SAY_CHARS} characters"));
    }
    let replies = match &reply["replies"] {
        Value::Null => vec![],
        Value::Array(items) => items
            .iter()
            .filter_map(|r| r.as_str().map(str::trim))
            .filter(|r| !r.is_empty())
            .map(|r| r.chars().take(BUILD_REPLY_CHARS).collect::<String>())
            .take(BUILD_REPLIES)
            .collect(),
        _ => return Err("replies must be a list of short labels".into()),
    };
    let proposal = match &reply["proposal"] {
        Value::Null => None,
        Value::Object(_) => Some(reply["proposal"].clone()),
        _ => return Err("proposal must be an object".into()),
    };
    let name = reply["name"]
        .as_str()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(|n| n.chars().take(BUILD_NAME_CHARS).collect());
    Ok(BuildReply {
        say: say.to_string(),
        replies,
        proposal,
        name,
        ready: reply["ready"].as_bool().unwrap_or(false),
    })
}

/// The prompt for one turn.
///
/// `guide` is the lotus-automation skill (the forms and their fields), `options` what the user's
/// machine offers (`authoring_options`), `proposal` the automation so far, and `problem` why the
/// last proposal was refused, so the agent fixes it this turn.
pub fn turn_prompt(
    guide: &str,
    options: &Value,
    history: &[BuildMessage],
    proposal: Option<&Value>,
    problem: Option<&str>,
) -> String {
    let start = history.len().saturating_sub(BUILD_HISTORY);
    let conversation: String = history[start..]
        .iter()
        .map(|m| match m.from {
            Speaker::User => format!("User: {}\n", m.text),
            Speaker::Agent => format!("You: {}\n", m.text),
        })
        .collect();
    let so_far = proposal.map_or_else(
        || "none yet".to_string(),
        |p| serde_json::to_string_pretty(p).unwrap_or_default(),
    );
    let problem = problem.map_or_else(String::new, |p| {
        format!("\nYour last proposal was refused: {p}\nFix it in this turn's proposal.\n")
    });
    format!(
        "You help the user set up ONE Lotus automation, inside Lotus's Automations panel. You have no tools \
and cannot save, change or turn on anything: the panel shows your proposal as a sentence, and the user \
presses Turn on, or Save and keep it off, when it reads right.\n\
\n\
How to reply, every turn (JSON, as the schema asks):\n\
- `say`: one or two short sentences to the user. Ask at most ONE question.\n\
- `replies`: 2 to {BUILD_REPLIES} short quick replies for that question. Each is sent AS the user's answer, word for word, \
when tapped: write real answers (\"acme/acme-web\", \"Weekdays at 9\", \"Only in Today\"), never instructions such as \
\"Type the repo name\". When the answer can only be typed, leave `replies` out; the user types it. Leave it out when you ask nothing.\n\
- `proposal`: the whole automation so far, exactly the `automation` object the guide's create tool takes \
(kind, form, and for pr_review optionally slack and github). Send it as soon as the kind is clear, and again \
each turn it changes; fill what you can and use sensible defaults for the rest.\n\
- `name`: a short name for the automation.\n\
- `ready`: true when nothing is left to ask; then `say` tells the user to read the sentence and turn it on.\n\
\n\
Use only ids from the options below (presets, GitHub accounts, projects, Slack channels and user groups). \
Never invent an id; ask instead. For repositories, offer the ones in `repos` as quick replies first. The guide below is written for an agent with the lotus_automation_* tools: \
ignore its steps about calling tools, summaries and waiting for a yes — the panel does that part.\n\
\n\
--- Guide ---\n{guide}\n\
--- Options on this machine ---\n{options}\n\
--- The automation so far ---\n{so_far}\n{problem}\
--- The conversation ---\n{conversation}",
        options = serde_json::to_string_pretty(options).unwrap_or_default(),
    )
}

/// A later turn of the same agent: only what is new — the user's message, and why its last
/// proposal was refused when it was.
pub fn follow_prompt(message: Option<&str>, problem: Option<&str>) -> String {
    let mut prompt = String::new();
    if let Some(problem) = problem {
        prompt.push_str(&format!(
            "Your last proposal was refused: {problem}\nFix it in this turn's proposal.\n"
        ));
    }
    if let Some(message) = message {
        prompt.push_str(&format!("User: {message}\n"));
    }
    prompt
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_reply_keeps_what_fits_and_drops_what_does_not() {
        let reply = parse_reply(&json!({
            "say": "  Where should it go?  ",
            "replies": ["DM me on Slack", "", "Only in Today", "a", "b", "c"],
            "proposal": { "kind": "agent_prompt", "form": {} },
            "name": "Morning brief"
        }))
        .unwrap();
        assert_eq!(reply.say, "Where should it go?");
        assert_eq!(reply.replies, ["DM me on Slack", "Only in Today", "a", "b"]);
        assert_eq!(reply.proposal.unwrap()["kind"], "agent_prompt");
        assert_eq!(reply.name.as_deref(), Some("Morning brief"));
        assert!(!reply.ready);
    }

    #[test]
    fn a_reply_without_words_or_with_a_bad_proposal_is_refused() {
        assert!(parse_reply(&json!({ "say": "  " })).is_err());
        assert!(parse_reply(&json!({ "say": "ok", "proposal": "pr_review" })).is_err());
        assert!(parse_reply(&json!({ "say": "ok", "replies": "yes" })).is_err());
        let plain = parse_reply(&json!({ "say": "Done.", "ready": true })).unwrap();
        assert!(plain.ready && plain.proposal.is_none() && plain.replies.is_empty());
    }

    #[test]
    fn the_prompt_carries_the_conversation_the_proposal_and_why_it_was_refused() {
        let history = vec![
            BuildMessage::user("Every weekday at 9, summarize my review queue"),
            BuildMessage {
                from: Speaker::Agent,
                text: "Where should it go?".into(),
                replies: vec!["Slack DM".into()],
            },
            BuildMessage::user("Slack DM"),
        ];
        let proposal = json!({ "kind": "agent_prompt", "form": { "prompt": "Summarize." } });
        let prompt = turn_prompt(
            "GUIDE",
            &json!({ "presets": [{ "id": "p1" }] }),
            &history,
            Some(&proposal),
            Some("form: missing field `presetId`"),
        );
        assert!(prompt.contains("--- Guide ---\nGUIDE"));
        assert!(prompt.contains("\"id\": \"p1\""));
        assert!(prompt.contains("\"prompt\": \"Summarize.\""));
        assert!(prompt.contains("refused: form: missing field `presetId`"));
        assert!(prompt.contains("User: Every weekday at 9, summarize my review queue\nYou: Where should it go?\nUser: Slack DM\n"));
        assert!(!turn_prompt("G", &json!({}), &history, None, None).contains("refused"));
        assert!(prompt.contains("never instructions such as"));
        assert!(prompt.contains("offer the ones in `repos`"));
    }

    #[test]
    fn a_later_turn_carries_only_what_is_new() {
        assert_eq!(
            follow_prompt(Some("Only in Today"), None),
            "User: Only in Today\n"
        );
        let retry = follow_prompt(None, Some("form: unknown field `colour`"));
        assert!(retry.starts_with("Your last proposal was refused: form: unknown field `colour`"));
        assert!(!retry.contains("User:"));
    }

    #[test]
    fn a_long_conversation_keeps_its_latest_messages() {
        let history: Vec<_> = (0..BUILD_HISTORY + 5)
            .map(|i| BuildMessage::user(&format!("message {i}")))
            .collect();
        let prompt = turn_prompt("G", &json!({}), &history, None, None);
        assert!(!prompt.contains("User: message 4\n"));
        assert!(prompt.contains("User: message 5\n"));
        assert!(prompt.contains(&format!("User: message {}\n", BUILD_HISTORY + 4)));
    }
}
