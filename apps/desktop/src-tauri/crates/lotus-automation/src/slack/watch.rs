//! Slack as a place LotusBot watches ([`WatchSource`], ADR-0072).
//!
//! One message has one owner. A review request that a PR review automation takes is that
//! automation's; LotusBot stays silent about it. Everything else is LotusBot's.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::search::{FoundMessage, SlackPerson};
use super::{decide, outgoing, read_message_text, ts_from_ms, Decision, SlackApi, SlackEvent, SlackMessage, SlackTrigger};
use crate::registry::BoxFuture;
use crate::store::Store;
use crate::watch::story::Emoji;
use crate::watch::{Act, Signal, Verdict, WatchSource};

pub const ID: &str = "slack";
/// The user wrote in this conversation a moment ago: they are in Slack and will see the answer.
const PRESENT_MS: i64 = 5 * 60_000;
/// How long a review automation may take to see a message: its missed-message check runs every five minutes.
const REVIEW_SEES_MS: i64 = 8 * 60_000;
/// How long it may take to decide once it saw it: the reply classifier and GitHub.
const REVIEW_DECIDES_MS: i64 = 90_000;

fn yes() -> bool {
    true
}

/// `sources.slack` in the watch's settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SlackWatch {
    /// Messages that mention the user: channels, threads and group messages.
    #[serde(default = "yes")]
    pub mentions: bool,
    /// One-to-one messages, mention or not.
    #[serde(default = "yes")]
    pub dms: bool,
}

impl Default for SlackWatch {
    fn default() -> Self {
        Self { mentions: true, dms: true }
    }
}

/// The running Slack session, as this source needs it.
pub trait SlackInbox: Send + Sync {
    /// The user's id and the API as them; `None` while Slack is not connected.
    fn session(&self) -> Option<(String, Arc<dyn SlackApi>)>;
    fn search(&self, query: &str) -> BoxFuture<Result<Vec<FoundMessage>, String>>;
    /// Those of `ids` Slack knows.
    fn people(&self, ids: Vec<String>) -> BoxFuture<HashMap<String, SlackPerson>>;
}

/// Where a reply or a reaction goes: a signal's `target`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Target {
    channel: String,
    ts: String,
    thread_ts: Option<String>,
    im: bool,
    user: String,
    /// As Slack sent it: the review rules read its markup.
    raw: String,
}

pub struct SlackSource {
    inbox: Arc<dyn SlackInbox>,
    store: Arc<Store>,
}

impl SlackSource {
    pub fn new(inbox: Arc<dyn SlackInbox>, store: Arc<Store>) -> Self {
        Self { inbox, store }
    }
}

const NOT_CONNECTED: &str = "Slack is not connected";

fn ms(ts: &str) -> i64 {
    (ts.parse::<f64>().unwrap_or(0.0) * 1000.0) as i64
}

fn signal(m: FoundMessage) -> Signal {
    // A thread is its own conversation; a channel's top level is one per message, since two
    // mentions there are two talks.
    let conversation = match (&m.thread_ts, m.im || m.group) {
        (Some(thread), _) => format!("{}/{thread}", m.channel),
        (None, true) => m.channel.clone(),
        (None, false) => format!("{}/{}", m.channel, m.ts),
    };
    Signal {
        key: format!("{ID}:{}:{}", m.channel, m.ts),
        source: ID.into(),
        conversation,
        person: m.user.clone(),
        place: if m.im {
            "DM".into()
        } else if m.group {
            "group message".into()
        } else {
            format!("#{}", m.channel_name)
        },
        text: m.text.clone(),
        link: m.permalink,
        at_ms: ms(&m.ts),
        target: json!(Target { channel: m.channel, ts: m.ts, thread_ts: m.thread_ts, im: m.im, user: m.user, raw: m.text }),
    }
}

/// The talks a message's answer may be in: its own, and the thread it started.
fn talks(signal: &Signal, to: &Target) -> [String; 2] {
    [signal.conversation.clone(), format!("{}/{}", to.channel, to.ts)]
}

/// What the user wrote lately, newest results first: the talk, and when.
async fn mine(inbox: &dyn SlackInbox, me: &str) -> Result<Vec<(String, i64)>, String> {
    let found = inbox.search("from:me").await?;
    Ok(found.into_iter().filter(|m| m.user == me).map(|m| (ms(&m.ts), signal(m))).map(|(at, s)| (s.conversation, at)).collect())
}

fn target(signal: &Signal) -> Result<Target, String> {
    serde_json::from_value(signal.target.clone()).map_err(|e| format!("this message cannot be answered from here: {e}"))
}

/// Slack's markup as a person reads it: `<@U1>` → `@Rina`, `<url|label>` → `label`.
pub fn readable(text: &str, people: &HashMap<String, SlackPerson>) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(open) = rest.find('<') {
        out.push_str(&rest[..open]);
        let after = &rest[open + 1..];
        let Some(close) = after.find('>') else {
            rest = &rest[open..];
            break;
        };
        let (what, label) = after[..close].split_once('|').map_or((&after[..close], None), |(t, l)| (t, Some(l)));
        let shown = match what.strip_prefix('@') {
            Some(user) => format!("@{}", people.get(user).map(|p| p.name.as_str()).or(label).unwrap_or("someone")),
            None if what.starts_with('!') || what.starts_with('#') => {
                let sign = if what.starts_with('!') { "@" } else { "#" };
                let name = label.unwrap_or_else(|| what[1..].split('^').next().unwrap_or_default());
                format!("{sign}{}", name.trim_start_matches(['@', '#']))
            }
            None => label.unwrap_or(what).to_string(),
        };
        out.push_str(&shown);
        rest = &after[close + 1..];
    }
    out.push_str(rest);
    out.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Owner {
    LotusBot,
    Review,
    Undecided,
}

/// Whether a PR review automation takes `t`. The same rules it uses itself say whether it would;
/// what it recorded says whether it did.
fn owner(store: &Store, me: &str, t: &Target, now_ms: i64) -> crate::Result<Owner> {
    let mut found = Owner::LotusBot;
    for automation in store.list_automations()? {
        if !automation.enabled || automation.trigger.kind != ID || automation.action.kind != "pr_review" {
            continue;
        }
        let Ok(trigger) = serde_json::from_value::<SlackTrigger>(automation.trigger.config.clone()) else { continue };
        let mut text = t.raw.clone();
        if let (Some(thread), true) = (&t.thread_ts, read_message_text(&text).pull_requests.is_empty()) {
            // A reply in a review's thread is about that thread's PRs, as the listener reads it.
            for pr in store.prs_in_thread(&automation.id, &t.channel, thread)? {
                text.push_str(&format!("\n{}", pr.url()));
            }
        }
        let message = SlackMessage {
            channel: t.channel.clone(),
            user: Some(t.user.clone()),
            text,
            ts: t.ts.clone(),
            thread_ts: t.thread_ts.clone(),
            subtype: None,
        };
        if !matches!(decide(&SlackEvent::Message(message), &trigger, me), Decision::Review(_)) {
            continue;
        }
        let claim = store.slack_review_claim(&automation.id, &t.channel, &t.ts)?;
        if claim.taken {
            return Ok(Owner::Review);
        }
        let open_until = match claim.seen_ms {
            Some(seen) => seen + REVIEW_DECIDES_MS,
            None => ms(&t.ts) + REVIEW_SEES_MS,
        };
        if now_ms < open_until {
            found = Owner::Undecided;
        }
    }
    Ok(found)
}

/// Slack's name for each reaction LotusBot may offer.
fn emoji_name(emoji: Emoji) -> &'static str {
    match emoji {
        Emoji::Thanks => "pray",
        Emoji::ThumbsUp => "+1",
        Emoji::Party => "tada",
        Emoji::Heart => "heart",
        Emoji::Eyes => "eyes",
        Emoji::Done => "white_check_mark",
    }
}

impl WatchSource for SlackSource {
    fn id(&self) -> &'static str {
        ID
    }

    fn find(&self, settings: &Value, since_ms: i64) -> BoxFuture<Result<Vec<Signal>, String>> {
        let settings = serde_json::from_value::<SlackWatch>(settings.clone());
        let inbox = Arc::clone(&self.inbox);
        Box::pin(async move {
            let settings = settings.map_err(|e| format!("Slack settings: {e}"))?;
            let (me, _) = inbox.session().ok_or(NOT_CONNECTED)?;
            let mut found = Vec::new();
            if settings.mentions {
                // With DMs off, a DM that mentions the user is still a DM.
                found.extend(inbox.search(&format!("<@{me}>")).await?.into_iter().filter(|m| !m.im));
            }
            if settings.dms {
                // `to:me` also returns group messages; those count only with a mention.
                found.extend(inbox.search("to:me").await?.into_iter().filter(|m| m.im));
            }
            let since = ts_from_ms(since_ms);
            let mut keys = HashSet::new();
            Ok(found
                .into_iter()
                .filter(|m| m.user != me && m.user != "USLACKBOT" && super::ts_after(&m.ts, &since))
                .map(signal)
                .filter(|s| keys.insert(s.key.clone()))
                .collect())
        })
    }

    fn judge(&self, new: Vec<Signal>, now_ms: i64) -> BoxFuture<Result<Vec<Verdict>, String>> {
        let (inbox, store) = (Arc::clone(&self.inbox), Arc::clone(&self.store));
        Box::pin(async move {
            let (me, _) = inbox.session().ok_or(NOT_CONNECTED)?;
            let mine = mine(inbox.as_ref(), &me).await?;
            let mut ids: Vec<String> = new.iter().flat_map(|s| {
                let mut ids = read_message_text(&s.text).users;
                ids.push(s.person.clone());
                ids
            }).collect();
            ids.sort();
            ids.dedup();
            let people = inbox.people(ids).await;
            new.into_iter()
                .map(|s| {
                    let to = target(&s)?;
                    let person = people.get(&to.user);
                    if person.is_some_and(|p| p.bot) {
                        return Ok(Verdict::Drop("a bot wrote it".into()));
                    }
                    let talks = talks(&s, &to);
                    if let Some(at) = mine.iter().filter(|(talk, _)| talks.contains(talk)).map(|(_, at)| at).max() {
                        if *at > s.at_ms {
                            return Ok(Verdict::Drop("you answered already".into()));
                        }
                        if now_ms - at < PRESENT_MS {
                            return Ok(Verdict::Wait);
                        }
                    }
                    Ok(match owner(&store, &me, &to, now_ms).map_err(|e| e.to_string())? {
                        Owner::Review => Verdict::Drop("a PR review has it".into()),
                        Owner::Undecided => Verdict::Wait,
                        Owner::LotusBot => Verdict::Tell(Signal {
                            person: person.map_or_else(|| "Someone".to_string(), |p| p.name.clone()),
                            text: readable(&s.text, &people),
                            ..s
                        }),
                    })
                })
                .collect()
        })
    }

    fn wrote_since(&self, signal: &Signal, since_ms: i64) -> BoxFuture<Result<Option<i64>, String>> {
        let (talks, inbox) = (target(signal).map(|to| talks(signal, &to)), Arc::clone(&self.inbox));
        Box::pin(async move {
            let talks = talks?;
            let (me, _) = inbox.session().ok_or(NOT_CONNECTED)?;
            Ok(mine(inbox.as_ref(), &me).await?.into_iter().filter(|(talk, at)| talks.contains(talk) && *at > since_ms).map(|(_, at)| at).min())
        })
    }

    fn act(&self, signal: &Signal, act: Act) -> BoxFuture<Result<(), String>> {
        let (to, session) = (target(signal), self.inbox.session());
        Box::pin(async move {
            let to = to?;
            let (_, api) = session.ok_or(NOT_CONNECTED)?;
            match act {
                Act::Reply { text } => {
                    if text.trim().is_empty() {
                        return Err("the reply is empty".into());
                    }
                    // No trusted mentions: a draft can quote Slack, and must never ping a channel.
                    let text = outgoing(text.trim(), "");
                    match (&to.thread_ts, to.im) {
                        // In a DM people answer in the talk, not in a thread under it.
                        (None, true) => api.post_message(&to.channel, &text).await,
                        (thread, _) => api.post_reply(&to.channel, thread.as_deref().unwrap_or(&to.ts), &text).await,
                    }
                    .map(drop)
                }
                Act::React { emoji } => match api.add_reaction(&to.channel, &to.ts, emoji_name(emoji)).await {
                    // Added from Slack meanwhile: what the user wanted is there.
                    Err(e) if e.contains("already_reacted") => Ok(()),
                    other => other,
                },
            }
        })
    }
}
