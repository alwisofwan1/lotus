//! Replies from a page to one request the app made of it (snapshot, search, logs, action).
//!
//! A request registers a reply channel under a fresh id before its script runs in the page; the
//! page's reply, which carries that id as `requestId`, is handed straight to the one caller that
//! waits for it. Before this, replies went to one slot per browser that handlers polled every
//! 50 ms: two requests at once overwrote each other's reply and both timed out.
//!
//! The wire format is unchanged: the page still sends `{"action": …, "requestId": …}`.
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::oneshot;

#[derive(Debug)]
struct Pending {
    /// The browser the request went to. A reply from any other browser is not this one's.
    target: String,
    reply: oneshot::Sender<String>,
}

/// Every request still waiting for its page. Managed as Tauri state and shared with the API.
#[derive(Debug, Default, Clone)]
pub struct PageRpc(Arc<Mutex<HashMap<String, Pending>>>);

/// Why a reply was not handed to a caller.
#[derive(Debug, PartialEq, Eq)]
pub enum Undelivered {
    /// No `requestId` in the payload.
    NoRequestId,
    /// Nobody waits for that id: it timed out, was answered already, or never existed.
    NobodyWaits,
    /// The id belongs to a request made of another browser.
    WrongTarget,
}

impl PageRpc {
    fn pending(&self) -> MutexGuard<'_, HashMap<String, Pending>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Starts a request to `target`. Run the page script with [`PageCall::id`], then wait.
    pub fn call(&self, target: &str) -> PageCall {
        let id = uuid::Uuid::new_v4().to_string();
        let (reply, receiver) = oneshot::channel();
        self.pending().insert(id.clone(), Pending { target: target.to_string(), reply });
        PageCall { rpc: self.clone(), id, receiver: Some(receiver) }
    }

    /// Hands a page's reply to the caller waiting for its `requestId`. `target` is the browser
    /// the reply came from, as the webview label proved it, never as the page claims.
    pub fn deliver(&self, target: &str, payload: String) -> Result<(), Undelivered> {
        let id = request_id(&payload).ok_or(Undelivered::NoRequestId)?;
        let mut pending = self.pending();
        match pending.get(&id) {
            None => return Err(Undelivered::NobodyWaits),
            Some(waiting) if waiting.target != target => return Err(Undelivered::WrongTarget),
            Some(_) => {}
        }
        let waiting = pending.remove(&id).expect("checked above");
        drop(pending);
        // The caller may have just given up; then the reply has nowhere to go.
        waiting.reply.send(payload).map_err(|_| Undelivered::NobodyWaits)
    }

    /// The browser closed: every request to it ends now instead of at its deadline.
    pub fn forget_target(&self, target: &str) {
        self.pending().retain(|_, waiting| waiting.target != target);
    }

    #[cfg(test)]
    fn waiting(&self) -> usize {
        self.pending().len()
    }
}

/// One request waiting for its page. Dropping it withdraws the request.
#[derive(Debug)]
pub struct PageCall {
    rpc: PageRpc,
    id: String,
    receiver: Option<oneshot::Receiver<String>>,
}

impl PageCall {
    /// The id the page script must send back as `requestId`.
    pub fn id(&self) -> &str {
        &self.id
    }

    /// The page's reply, or `None` when `budget` runs out or the browser closed first.
    pub async fn reply(mut self, budget: Duration) -> Option<String> {
        let receiver = self.receiver.take()?;
        tokio::time::timeout(budget, receiver).await.ok()?.ok()
    }
}

impl Drop for PageCall {
    fn drop(&mut self) {
        self.rpc.pending().remove(&self.id);
    }
}

fn request_id(payload: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(payload).ok()?;
    Some(value.get("requestId")?.as_str()?.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(id: &str, action: &str) -> String {
        serde_json::json!({ "action": action, "requestId": id }).to_string()
    }

    const BUDGET: Duration = Duration::from_secs(2);

    #[tokio::test]
    async fn a_reply_reaches_the_caller_that_asked() {
        let rpc = PageRpc::default();
        let call = rpc.call("node-1");
        let payload = reply(call.id(), "snapshot");
        assert_eq!(rpc.deliver("node-1", payload.clone()), Ok(()));
        assert_eq!(call.reply(BUDGET).await, Some(payload));
        assert_eq!(rpc.waiting(), 0);
    }

    #[tokio::test]
    async fn two_requests_to_one_browser_both_get_their_own_reply() {
        let rpc = PageRpc::default();
        let snapshot = rpc.call("node-1");
        let action = rpc.call("node-1");
        let snapshot_reply = reply(snapshot.id(), "snapshot");
        let action_reply = reply(action.id(), "action-result");
        // The later request is answered first; with one slot per browser this lost the snapshot.
        rpc.deliver("node-1", action_reply.clone()).unwrap();
        rpc.deliver("node-1", snapshot_reply.clone()).unwrap();
        assert_eq!(action.reply(BUDGET).await, Some(action_reply));
        assert_eq!(snapshot.reply(BUDGET).await, Some(snapshot_reply));
    }

    #[tokio::test]
    async fn a_reply_from_another_browser_is_refused_and_the_request_keeps_waiting() {
        let rpc = PageRpc::default();
        let call = rpc.call("node-1");
        let payload = reply(call.id(), "snapshot");
        assert_eq!(rpc.deliver("node-2", payload.clone()), Err(Undelivered::WrongTarget));
        assert_eq!(rpc.deliver("node-1", payload.clone()), Ok(()));
        assert_eq!(call.reply(BUDGET).await, Some(payload));
    }

    #[tokio::test]
    async fn a_second_copy_of_a_reply_is_not_delivered() {
        let rpc = PageRpc::default();
        let call = rpc.call("node-1");
        let payload = reply(call.id(), "snapshot");
        rpc.deliver("node-1", payload.clone()).unwrap();
        assert_eq!(rpc.deliver("node-1", payload), Err(Undelivered::NobodyWaits));
        assert!(call.reply(BUDGET).await.is_some());
    }

    #[tokio::test]
    async fn a_request_with_no_reply_times_out_and_is_withdrawn() {
        let rpc = PageRpc::default();
        let call = rpc.call("node-1");
        let id = call.id().to_string();
        assert_eq!(call.reply(Duration::from_millis(20)).await, None);
        assert_eq!(rpc.waiting(), 0);
        assert_eq!(rpc.deliver("node-1", reply(&id, "snapshot")), Err(Undelivered::NobodyWaits));
    }

    #[tokio::test]
    async fn closing_the_browser_ends_its_requests_at_once() {
        let rpc = PageRpc::default();
        let call = rpc.call("node-1");
        let other = rpc.call("node-2");
        rpc.forget_target("node-1");
        let started = std::time::Instant::now();
        assert_eq!(call.reply(Duration::from_secs(10)).await, None);
        assert!(started.elapsed() < Duration::from_secs(1), "must not wait for the deadline");
        assert_eq!(rpc.waiting(), 1, "other browsers keep their requests");
        drop(other);
    }

    #[test]
    fn a_payload_without_a_request_id_is_not_a_reply() {
        let rpc = PageRpc::default();
        assert_eq!(rpc.deliver("node-1", r#"{"action":"snapshot"}"#.into()), Err(Undelivered::NoRequestId));
        assert_eq!(rpc.deliver("node-1", "not json".into()), Err(Undelivered::NoRequestId));
    }
}
