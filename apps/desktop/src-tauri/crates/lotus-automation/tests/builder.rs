//! A build's agent replies with a proposal; it must be exactly what `authoring` saves.

use lotus_automation::authoring::{build, parse_proposal};
use lotus_automation::builder::{apply_edit, parse_reply};
use serde_json::json;

/// A first turn as the real `claude` replied to "Every weekday at 9, summarize the PRs waiting for my
/// review" (probed 2026-12-05 with the builder's prompt and schema, ids replaced by placeholders).
fn first_turn() -> serde_json::Value {
    json!({
        "say": "Set: weekdays 09:00 Jakarta, PRs requesting dev-acme. Also send the summary as a Slack DM?",
        "replies": ["Slack DM too", "Lotus only", "Post to #code-review"],
        "name": "Morning PR review brief",
        "proposal": {
            "kind": "agent_prompt",
            "form": {
                "name": "Morning PR review brief",
                "prompt": "Give me a quick morning overview of the pull requests waiting for my review, most urgent first.",
                "presetId": "p1",
                "days": ["mon", "tue", "wed", "thu", "fri"],
                "time": "09:00",
                "timezone": "Asia/Jakarta",
                "includeReviewRequests": true,
                "account": "dev-acme"
            }
        },
        "ready": false
    })
}

#[test]
fn the_agents_proposal_builds_the_automation_it_describes() {
    let reply = parse_reply(&first_turn()).unwrap();
    assert_eq!(reply.replies.len(), 3);
    let new = build(parse_proposal(reply.proposal.unwrap()).unwrap()).unwrap();
    assert_eq!(new.name, "Morning PR review brief");
    assert_eq!(new.action.kind, "agent_prompt");
}

#[test]
fn a_proposal_the_forms_refuse_is_refused_with_the_field_at_fault() {
    let mut turn = first_turn();
    turn["proposal"]["form"]["colour"] = json!("blue");
    let err =
        build(parse_proposal(parse_reply(&turn).unwrap().proposal.unwrap()).unwrap()).unwrap_err();
    assert!(err.starts_with("form:"), "{err}");
}

#[test]
fn a_word_the_user_changes_still_builds_and_changes_the_schedule() {
    let proposal = parse_reply(&first_turn()).unwrap().proposal.unwrap();
    let (edited, notes) = apply_edit(&proposal, &json!({ "days": ["sat"], "time": "07:30", "dmSelf": true })).unwrap();
    assert_eq!(notes.len(), 3);
    let new = build(parse_proposal(edited).unwrap()).unwrap();
    let saved = serde_json::to_string(&new.trigger).unwrap();
    assert!(saved.contains("30 7 * * 6"), "{saved}");
    assert_eq!(new.action.config["dm_self"], true);
}
