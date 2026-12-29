use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

use super::super::{on_bridge_message, BridgeMessage, ChatRuntime};
use super::*;

fn runtime() -> (ChatRuntime, String) {
    let rt = ChatRuntime::with_store(Ok(Store::in_memory()));
    let lead = chat(&rt, None);
    (rt, lead)
}

fn chat(rt: &ChatRuntime, parent: Option<&str>) -> String {
    let dir = std::env::temp_dir().to_string_lossy().into_owned();
    let id = rt.create_thread(&dir, None, None, None, None, None, None).unwrap().id;
    if let Some(parent) = parent {
        rt.inner.core.lock().store().unwrap().set_parent(&id, parent).unwrap();
    }
    id
}

/// A chat `lead` handed work to, with its turn running.
fn worker(rt: &ChatRuntime, lead: &str, title: &str) -> String {
    let id = chat(rt, Some(lead));
    rt.rename_thread(&id, title).unwrap();
    rt.owe(lead, &id);
    start(rt, &id);
    id
}

fn feed(rt: &ChatRuntime, thread_id: &str, event: Value) {
    on_bridge_message(&Arc::downgrade(&rt.inner), 0, BridgeMessage::Event { thread_id: thread_id.into(), event });
}

fn start(rt: &ChatRuntime, id: &str) {
    feed(rt, id, json!({"type": "turn/started", "turnId": "t", "input": null}));
}

fn end(rt: &ChatRuntime, id: &str) {
    feed(rt, id, json!({"type": "turn/completed", "turnId": "t", "status": "completed", "error": null, "usage": null}));
}

fn ask(rt: &ChatRuntime, id: &str, interaction: &str, kind: &str) {
    feed(rt, id, json!({"type": "interaction/requested", "turnId": "t", "interaction": {"id": interaction, "kind": kind}}));
}

#[test]
fn an_idle_lead_hears_about_each_worker_as_it_stops_not_when_all_have() {
    let (rt, lead) = runtime();
    let (fast, slow) = (worker(&rt, &lead, "Fast"), worker(&rt, &lead, "Slow"));
    assert_eq!(rt.take_wake(&lead).0, None, "both still work");
    end(&rt, &fast);
    let note = rt.take_wake(&lead).0.unwrap();
    assert!(note.starts_with("<lotus-notice shown=\"Finished: Fast\">"), "{note}");
    assert!(note.contains(&fast) && !note.contains(&slow));
    assert_eq!(rt.take_wake(&lead).0, None, "told once");
    end(&rt, &slow);
    assert!(rt.take_wake(&lead).0.unwrap().contains("shown=\"Finished: Slow\""));
    assert!(!rt.owes(&lead));
}

#[test]
fn a_chat_the_user_goes_on_with_does_not_wake_its_old_lead() {
    let (rt, lead) = runtime();
    let child = worker(&rt, &lead, "Done long ago");
    end(&rt, &child);
    rt.take_wake(&lead).0.unwrap();
    start(&rt, &child);
    end(&rt, &child);
    assert_eq!(rt.take_wake(&lead), (None, false));
}

#[test]
fn a_running_lead_is_left_alone_until_its_turn_ends() {
    let (rt, lead) = runtime();
    let child = worker(&rt, &lead, "A");
    start(&rt, &lead);
    end(&rt, &child);
    assert_eq!(rt.take_wake(&lead), (None, false));
    end(&rt, &lead);
    assert!(rt.take_wake(&lead).0.is_some());
}

#[test]
fn a_question_and_a_permission_each_wake_the_lead_once_and_the_child_stays_owed() {
    let (rt, lead) = runtime();
    let child = worker(&rt, &lead, "A");
    ask(&rt, &child, "q1", "question");
    assert!(rt.take_wake(&lead).0.unwrap().contains("shown=\"Asks: A\""));
    assert_eq!(rt.take_wake(&lead).0, None, "the same question once");
    feed(&rt, &child, json!({"type": "interaction/resolved", "interactionId": "q1", "decision": "allowed"}));
    ask(&rt, &child, "p1", "toolPermission");
    assert!(rt.take_wake(&lead).0.unwrap().contains("shown=\"Needs you: A\""));
    feed(&rt, &child, json!({"type": "interaction/resolved", "interactionId": "p1", "decision": "allowed"}));
    end(&rt, &child);
    assert!(rt.take_wake(&lead).0.unwrap().contains("shown=\"Finished: A\""));
}

#[test]
fn a_worker_waiting_for_its_own_workers_is_not_reported_as_finished() {
    let (rt, lead) = runtime();
    let middle = worker(&rt, &lead, "Middle");
    let bottom = worker(&rt, &middle, "Bottom");
    end(&rt, &middle);
    assert_eq!(rt.take_wake(&lead), (None, false));
    end(&rt, &bottom);
    assert!(rt.take_wake(&middle).0.unwrap().contains("Finished: Bottom"));
    start(&rt, &middle);
    end(&rt, &middle);
    assert!(rt.take_wake(&lead).0.unwrap().contains("Finished: Middle"));
}

#[test]
fn a_message_from_the_user_ends_the_leads_wait_and_the_workers_go_on() {
    let (rt, lead) = runtime();
    let child = worker(&rt, &lead, "A");
    let tokio = tokio::runtime::Runtime::new().unwrap();
    let (ids, long) = (std::slice::from_ref(&child), Duration::from_secs(60));
    rt.user_wrote(&lead);
    let began = std::time::Instant::now();
    let waited = tokio.block_on(rt.wait_children(Some(&lead), ids, long)).unwrap();
    assert!(began.elapsed() < Duration::from_secs(5));
    assert_eq!((&waited["userWrote"], &waited["timedOut"]), (&json!(true), &json!(false)));
    assert_eq!(waited["children"][0]["status"], "working");
    assert!(rt.owes(&lead), "it still hears when the worker stops");
    // The same message does not end a second wait.
    let again = tokio.block_on(rt.wait_children(Some(&lead), ids, Duration::ZERO)).unwrap();
    assert_eq!((&again["userWrote"], &again["timedOut"]), (&json!(false), &json!(true)));
}

#[test]
fn a_message_read_long_before_the_wait_does_not_end_it() {
    let (rt, lead) = runtime();
    rt.user_wrote(&lead);
    assert!(!rt.take_user_wrote(&lead, now_ms() + JUST_BEFORE_MS + 1000));
}

#[test]
fn a_restart_keeps_who_is_owed_and_reports_a_worker_it_cut_off() {
    let dir = std::env::temp_dir().join(format!("lotus-owed-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    let db = dir.join("chat.sqlite3");
    let (lead, child) = {
        let rt = ChatRuntime::open(&db);
        let lead = chat(&rt, None);
        let child = worker(&rt, &lead, "Cut off");
        (lead, child)
    };
    let rt = ChatRuntime::open(&db);
    assert!(rt.owes(&lead));
    rt.inner.core.lock().wake_delay = Duration::from_secs(600);
    tokio::runtime::Runtime::new().unwrap().block_on(rt.resume_wakes());
    let note = rt.take_wake(&lead).0.unwrap();
    assert!(note.contains(&child), "{note}");
    drop(rt);
    assert!(!ChatRuntime::open(&db).owes(&lead), "told, so no longer owed after the next restart");
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn a_deleted_worker_is_dropped() {
    let (rt, lead) = runtime();
    let child = worker(&rt, &lead, "A");
    rt.inner.core.lock().store().unwrap().delete_thread(&child).unwrap();
    assert_eq!(rt.take_wake(&lead), (None, false));
    assert!(!rt.owes(&lead));
}

#[test]
fn a_worker_reported_as_finished_reads_as_done_even_when_the_user_writes_meanwhile() {
    let (rt, lead) = runtime();
    let child = worker(&rt, &lead, "A");
    end(&rt, &child);
    rt.take_wake(&lead).0.unwrap();
    start(&rt, &lead);
    rt.user_wrote(&lead);
    let tokio = tokio::runtime::Runtime::new().unwrap();
    let waited = tokio.block_on(rt.wait_children(Some(&lead), std::slice::from_ref(&child), Duration::from_secs(60))).unwrap();
    assert_eq!((&waited["children"][0]["status"], &waited["userWrote"]), (&json!("done"), &json!(false)));
    // Given work again, it is working again.
    rt.owe(&lead, &child);
    start(&rt, &child);
    let waited = tokio.block_on(rt.wait_children(Some(&lead), std::slice::from_ref(&child), Duration::ZERO)).unwrap();
    assert_eq!(waited["children"][0]["status"], "working");
}
