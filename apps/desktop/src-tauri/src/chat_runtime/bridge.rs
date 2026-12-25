//! The chat-bridge process (`apps/desktop/scripts/chat-bridge/main.ts`): JSON-RPC 2.0 over stdio,
//! one line per message. One bridge serves every thread. Requests from Rust get a numeric id and a
//! timeout; the bridge's own requests (tool approvals) are answered later through `reply`.
//!
//! The bridge exits by itself when its stdin closes, so it cannot outlive Lotus.

use crate::no_window::NoWindow;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::oneshot;

use super::launch::LaunchCommand;

/// Must match `CHAT_BRIDGE_PROTOCOL_VERSION` in `scripts/chat-bridge/protocol.ts`.
const PROTOCOL_VERSION: u64 = 0;
pub(crate) const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const STDERR_TAIL_CHARS: usize = 4_000;

pub enum BridgeMessage {
    /// A translated ThreadEvent (`thread/event`). The bridge's own seq is dropped; the store
    /// numbers events.
    Event { thread_id: String, event: Value },
    /// The bridge's PreToolUse hook asks the approval gate about a risky command (`gate.rs`);
    /// answered through `reply` with `id`.
    GateRequest { id: String, params: Value },
    /// The process is gone. Carries the end of its stderr.
    Exited { error: String },
}

type Pending = Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>;

pub struct Bridge {
    stdin: tokio::sync::Mutex<ChildStdin>,
    pending: Arc<Pending>,
    next_id: AtomicU64,
    alive: Arc<AtomicBool>,
    _child: Child,
}

/// `launch.env` is the whole environment: added to Lotus's own, what `bridge_env` took out came back.
fn command(launch: &LaunchCommand) -> Command {
    let mut command = Command::new(&launch.program).no_window();
    command.args(&launch.args).env_clear().envs(&launch.env);
    command
}

impl Bridge {
    pub async fn spawn(
        launch: LaunchCommand,
        on_message: impl Fn(BridgeMessage) + Send + Sync + 'static,
    ) -> Result<Arc<Self>, String> {
        let mut child = command(&launch)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| {
                format!(
                    "could not start the chat bridge ({}): {e}",
                    launch.program.display()
                )
            })?;
        let stdin = child.stdin.take().ok_or("chat bridge has no stdin")?;
        let stdout = child.stdout.take().ok_or("chat bridge has no stdout")?;
        let stderr = child.stderr.take().ok_or("chat bridge has no stderr")?;

        let pending: Arc<Pending> = Arc::default();
        let alive = Arc::new(AtomicBool::new(true));
        let stderr_tail = Arc::new(Mutex::new(String::new()));

        let tail = Arc::clone(&stderr_tail);
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                eprintln!("{line}");
                let mut tail = tail.lock();
                tail.push_str(&line);
                tail.push('\n');
                if tail.len() > STDERR_TAIL_CHARS {
                    let cut = tail.len() - STDERR_TAIL_CHARS;
                    let cut = (cut..tail.len())
                        .find(|i| tail.is_char_boundary(*i))
                        .unwrap_or(0);
                    tail.drain(..cut);
                }
            }
        });

        let (reader_pending, reader_alive) = (Arc::clone(&pending), Arc::clone(&alive));
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                route_line(&line, &reader_pending, &on_message);
            }
            reader_alive.store(false, Ordering::SeqCst);
            for (_, waiter) in reader_pending.lock().drain() {
                let _ = waiter.send(Err("The chat bridge stopped unexpectedly.".into()));
            }
            // Let the stderr reader catch up so the tail holds the reason.
            tokio::time::sleep(Duration::from_millis(50)).await;
            let error = exit_error(&stderr_tail.lock());
            on_message(BridgeMessage::Exited { error });
        });

        let bridge = Arc::new(Self {
            stdin: tokio::sync::Mutex::new(stdin),
            pending,
            next_id: AtomicU64::new(1),
            alive,
            _child: child,
        });
        let hello = bridge.request("initialize", json!({})).await?;
        let version = hello.get("protocolVersion").and_then(Value::as_u64);
        if version != Some(PROTOCOL_VERSION) {
            return Err(format!(
                "chat bridge speaks protocol {version:?}, Lotus expects {PROTOCOL_VERSION}"
            ));
        }
        if hello.get("claudePath").is_none_or(Value::is_null) {
            return Err("Claude Code was not found. Install it, or set LOTUS_CLAUDE_PATH.".into());
        }
        Ok(bridge)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    pub async fn request(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().insert(id, tx);
        if let Err(error) = self
            .write(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))
            .await
        {
            self.pending.lock().remove(&id);
            return Err(error);
        }
        match tokio::time::timeout(REQUEST_TIMEOUT, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err("The chat bridge stopped unexpectedly.".into()),
            Err(_) => {
                self.pending.lock().remove(&id);
                Err(format!(
                    "the chat bridge did not answer {method} in {}s",
                    REQUEST_TIMEOUT.as_secs()
                ))
            }
        }
    }

    /// Answers a request the bridge sent (a tool approval).
    pub async fn reply(&self, id: &str, result: Value) -> Result<(), String> {
        self.write(json!({ "jsonrpc": "2.0", "id": id, "result": result }))
            .await
    }

    async fn write(&self, message: Value) -> Result<(), String> {
        if !self.is_alive() {
            return Err("the chat bridge is not running".into());
        }
        let mut line = message.to_string();
        line.push('\n');
        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("write to the chat bridge: {e}"))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("write to the chat bridge: {e}"))
    }
}

fn route_line(line: &str, pending: &Pending, on_message: &impl Fn(BridgeMessage)) {
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        eprintln!(
            "[chat-runtime] dropped a non-JSON line from the bridge: {}",
            line.chars().take(120).collect::<String>()
        );
        return;
    };
    let method = message.get("method").and_then(Value::as_str);
    match (method, message.get("id")) {
        // A reply to one of our requests.
        (None, Some(id)) => {
            let Some(waiter) = id.as_u64().and_then(|id| pending.lock().remove(&id)) else {
                return;
            };
            let result = match message.get("error") {
                Some(error) => Err(error
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("chat bridge error")
                    .to_string()),
                None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
            };
            let _ = waiter.send(result);
        }
        (Some("thread/event"), _) => {
            let params = message.get("params");
            let thread_id = params
                .and_then(|p| p.get("threadId"))
                .and_then(Value::as_str);
            let event = params
                .and_then(|p| p.get("event"))
                .filter(|e| e.get("type").is_some_and(Value::is_string));
            if let (Some(thread_id), Some(event)) = (thread_id, event) {
                on_message(BridgeMessage::Event {
                    thread_id: thread_id.to_string(),
                    event: event.clone(),
                });
            }
        }
        (Some("gate/request"), Some(id)) => {
            if let Some(id) = id.as_str() {
                on_message(BridgeMessage::GateRequest {
                    id: id.to_string(),
                    params: message.get("params").cloned().unwrap_or(Value::Null),
                });
            }
        }
        // `interaction/request` arrives right after the `interaction/requested` event that the UI
        // answers; `thread/ended` right after `session/ended`; `thread/raw` is for scripts only.
        _ => {}
    }
}

/// What the chat shows when the bridge process ends: the end of its stderr, without the bridge's
/// own `[chat-bridge] …` log lines. Those are notes (`ready`, a dropped line), never the cause; a
/// real crash prints its error and stack without the prefix. Seen 2026-12-14: a killed bridge
/// read "the chat bridge exited: [chat-bridge] ready".
fn exit_error(stderr_tail: &str) -> String {
    let reason: Vec<&str> = stderr_tail
        .lines()
        .filter(|line| !line.starts_with("[chat-bridge] ") && !line.trim().is_empty())
        .collect();
    if reason.is_empty() {
        "The chat bridge stopped unexpectedly.".to_string()
    } else {
        format!("The chat bridge stopped: {}", reason.join("\n"))
    }
}

#[cfg(test)]
mod tests {
    use super::exit_error;

    #[test]
    fn the_bridges_own_log_lines_are_not_the_reason_it_stopped() {
        assert_eq!(exit_error("[chat-bridge] ready\n"), "The chat bridge stopped unexpectedly.");
        assert_eq!(exit_error(""), "The chat bridge stopped unexpectedly.");
    }

    #[test]
    fn a_real_crash_keeps_its_own_words() {
        let tail = "[chat-bridge] ready\nTypeError: x is undefined\n    at main.ts:12\n";
        assert_eq!(exit_error(tail), "The chat bridge stopped: TypeError: x is undefined\n    at main.ts:12");
    }

    use super::*;

    #[test]
    fn routes_replies_and_events_and_ignores_the_rest() {
        let pending: Pending = Mutex::default();
        let (tx, mut rx) = oneshot::channel();
        pending.lock().insert(7, tx);
        let seen = Mutex::new(Vec::new());
        let on = |m: BridgeMessage| {
            if let BridgeMessage::Event { thread_id, event } = m {
                seen.lock()
                    .push((thread_id, event["type"].as_str().unwrap().to_string()));
            }
        };
        route_line(
            r#"{"jsonrpc":"2.0","id":7,"result":{"ok":true}}"#,
            &pending,
            &on,
        );
        route_line(
            r#"{"method":"thread/event","params":{"threadId":"t","seq":3,"at":1,"event":{"type":"turn/started"}}}"#,
            &pending,
            &on,
        );
        route_line(
            r#"{"method":"thread/event","params":{"threadId":"t","event":{"no":"type"}}}"#,
            &pending,
            &on,
        );
        route_line(
            r#"{"id":"interaction-1","method":"interaction/request","params":{}}"#,
            &pending,
            &on,
        );
        route_line("not json", &pending, &on);
        assert_eq!(rx.try_recv().unwrap(), Ok(json!({"ok": true})));
        assert_eq!(
            *seen.lock(),
            vec![("t".to_string(), "turn/started".to_string())]
        );
    }

    #[test]
    fn an_error_reply_rejects_the_request() {
        let pending: Pending = Mutex::default();
        let (tx, mut rx) = oneshot::channel();
        pending.lock().insert(1, tx);
        route_line(
            r#"{"id":1,"error":{"code":-32602,"message":"bad params"}}"#,
            &pending,
            &|_| {},
        );
        assert_eq!(rx.try_recv().unwrap(), Err("bad params".to_string()));
    }
}

#[cfg(test)]
mod gate_routing_tests {
    use super::*;

    #[test]
    fn a_gate_request_from_the_bridge_reaches_the_runtime_with_its_id() {
        let pending: Pending = Mutex::default();
        let seen = Mutex::new(Vec::new());
        let on = |m: BridgeMessage| {
            if let BridgeMessage::GateRequest { id, params } = m {
                seen.lock().push((id, params["target"].as_str().unwrap_or_default().to_string()));
            }
        };
        route_line(
            r#"{"id":"gate-request-1","method":"gate/request","params":{"threadId":"t","toolName":"Bash","title":"Merge a pull request","target":"gh pr merge 1","reason":null}}"#,
            &pending,
            &on,
        );
        assert_eq!(*seen.lock(), vec![("gate-request-1".to_string(), "gh pr merge 1".to_string())]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_bridge_gets_only_the_environment_it_was_given() {
        let env = std::collections::HashMap::from([("GIVEN".to_string(), "1".to_string())]);
        let out = command(&LaunchCommand { program: "/usr/bin/env".into(), args: vec![], env }).output().await.unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "GIVEN=1");
    }
}
