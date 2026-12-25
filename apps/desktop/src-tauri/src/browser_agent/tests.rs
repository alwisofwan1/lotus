use super::*;

fn chat(id: &str) -> Option<(Grantee, String)> {
    Some((Grantee::Chat(id.into()), "Claude".into()))
}

#[test]
fn a_browser_is_shared_with_the_agent_it_was_bound_to() {
    let agents = BrowserAgents::default();
    agents.bind("a", chat("c1"));
    agents.bind("b", Some((Grantee::Workspace("w1".into()), "Code".into())));
    let in_chat = Reader { chat: Some("c1".into()), workspace: None, pane: None, terminal: None };
    let in_ws = Reader { chat: None, workspace: Some("w1".into()), pane: None, terminal: None };
    assert_eq!(agents.shared_with(&in_chat), vec!["a"]);
    assert_eq!(agents.shared_with(&in_ws), vec!["b"]);
    assert!(agents.shared_with(&Reader { chat: Some("w1".into()), workspace: None, pane: None, terminal: None }).is_empty());
    agents.bind("a", None);
    assert!(agents.shared_with(&in_chat).is_empty());
}

/// A bar binds only when it mounts: a page closed to make room and loaded again under the same bar
/// was lost to its agent. With no bar left, the binding goes with the page.
#[test]
fn closing_a_page_ends_the_binding_only_without_a_bar() {
    let agents = BrowserAgents::default();
    agents.bind("a", chat("c1"));
    agents.closed("a", false);
    assert!(agents.bound("a").is_some_and(|b| b.mounted));
    agents.unmount("a", true);
    agents.closed("a", false);
    assert!(agents.bound("a").is_none());
}

/// The human closed the Preview or went to another chat: the agent keeps its page, and its pause.
#[test]
fn a_chats_agent_keeps_its_page_without_a_bar() {
    let agents = BrowserAgents::default();
    agents.bind("a", chat("c1"));
    agents.set_paused("a", true);
    agents.unmount("a", true);
    let bound = agents.bound("a").unwrap();
    assert!(bound.paused && !bound.mounted);
    agents.bind("a", chat("c1"));
    let bound = agents.bound("a").unwrap();
    assert!(bound.paused && bound.mounted);

    agents.unmount("a", false);
    assert!(agents.bound("a").is_none(), "no page: nothing to keep");
    agents.bind("b", Some((Grantee::Workspace("w1".into()), "Code".into())));
    agents.unmount("b", true);
    assert!(agents.bound("b").is_some_and(|b| !b.mounted), "a Code tab that is not on screen");
    agents.closed("b", false);
    assert!(agents.bound("b").is_none());
}

#[test]
fn a_page_lotus_made_does_not_replace_a_bar() {
    let agents = BrowserAgents::default();
    agents.bind_unseen("a", Grantee::Chat("c1".into()), "Nami");
    assert!(agents.bound("a").is_some_and(|b| !b.mounted && b.name == "Nami"));
    agents.bind("b", chat("c1"));
    agents.bind_unseen("b", Grantee::Chat("c1".into()), "Nami");
    assert!(agents.bound("b").is_some_and(|b| b.mounted));
}

#[test]
fn a_pause_survives_a_rebind_by_the_same_agent_only() {
    let agents = BrowserAgents::default();
    agents.bind("a", chat("c1"));
    assert!(agents.set_paused("a", true));
    agents.bind("a", chat("c1"));
    assert!(agents.bound("a").unwrap().paused);
    agents.bind("a", chat("c2"));
    assert!(!agents.bound("a").unwrap().paused);
    assert!(!agents.set_paused("none", true));
}

#[test]
fn one_open_browser_is_the_default_and_two_need_a_name() {
    assert_eq!(choose_target(&[], None).unwrap_err().0, StatusCode::FORBIDDEN);
    let one = vec!["a".to_string()];
    assert_eq!(choose_target(&one, None).unwrap(), "a");
    assert_eq!(choose_target(&one, Some("b")).unwrap_err().0, StatusCode::FORBIDDEN);
    let two = vec!["a".to_string(), "b".to_string()];
    let (status, text) = choose_target(&two, None).unwrap_err();
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(text.contains("a, b"));
    assert_eq!(choose_target(&two, Some(" b ")).unwrap(), "b");
}

#[tokio::test]
async fn an_answer_reaches_the_question_and_a_closed_browser_ends_it() {
    let agents = BrowserAgents::default();
    let view = |id: &str| AskView {
        id: id.into(),
        label: "a".into(),
        kind: AskKind::Site,
        sensitive: None,
        what: "read x".into(),
        why: String::new(),
        site: None,
        agent: "Claude".into(),
    };
    let first = agents.open_ask(view("1"));
    assert_eq!(agents.open_asks("a").len(), 1);
    assert!(agents.answer("1", Answer::Here));
    assert_eq!(first.await.unwrap(), Answer::Here);
    assert!(!agents.answer("1", Answer::Deny), "answered already");

    let second = agents.open_ask(view("2"));
    agents.closed("a", false);
    assert!(second.await.is_err(), "the browser closed: no answer");
    assert!(agents.open_asks("a").is_empty());
}

#[test]
fn names_and_colours() {
    let bound = Bound { grantee: Grantee::Chat("c".into()), name: "Claude".into(), paused: false, mounted: true, aside: false };
    assert_eq!(agent_name(Some(" Nami ".into()), &bound), "Nami");
    assert_eq!(agent_name(Some(" ".into()), &bound), "Claude");
    assert_eq!(agent_color("Nami"), agent_color("Nami"));
    assert!(agent_color("Nami").starts_with('#'));
}
