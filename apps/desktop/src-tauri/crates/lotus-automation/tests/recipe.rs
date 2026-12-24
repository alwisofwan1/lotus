//! A way of working the user teaches once (ADR-0074): an agent drafts, only the user saves.

use std::path::PathBuf;
use std::sync::Arc;

use lotus_automation::recipe::{Proposal, Recipe, RecipeAct, RecipeState, Recipes, Run, RunAct, StepReport, Words};
use lotus_automation::Store;
use serde_json::{json, Value};

const NOW: i64 = 1_798_000_000_000;

struct Desk {
    home: tempfile::TempDir,
    recipes: Recipes,
}

fn desk() -> Desk {
    let home = tempfile::tempdir().unwrap();
    let recipes = Recipes::new(Arc::new(Store::open(&home.path().join("automations.db")).unwrap()), vec![home.path().join("claude"), home.path().join("agents")]);
    Desk { home, recipes }
}

fn ask(value: Value) -> Proposal {
    serde_json::from_value(value).unwrap()
}

fn deploy() -> Value {
    json!({ "title": "Deploy Orbit", "when": "siapkan deploy", "lang": "id", "steps": [{ "text": "Pastikan CI hijau" }, { "text": "Coba di staging" }, { "text": "Deploy ke production", "ask": true }] })
}

fn save(recipe: &Recipe) -> RecipeAct {
    RecipeAct::Save { words: Words { title: recipe.title.clone(), when: recipe.when.clone(), steps: recipe.steps.clone() } }
}

impl Desk {
    fn propose(&self, value: Value, id: &str) -> Result<Recipe, String> {
        self.recipes.propose(ask(value), id.into(), false, NOW)
    }

    fn saved(&self) -> Recipe {
        let draft = self.propose(deploy(), "r1").unwrap();
        self.recipes.act("r1", save(&draft)).unwrap()
    }

    fn skill(&self, root: &str, name: &str) -> PathBuf {
        self.home.path().join(root).join(name).join("SKILL.md")
    }

    fn report(&self, run: &str, step: usize, state: &str) -> Result<Run, String> {
        let report: StepReport = serde_json::from_value(json!({ "run": run, "step": step, "state": state, "note": "ok" })).unwrap();
        self.recipes.report(&report)
    }
}

fn states(run: &Run) -> Vec<String> {
    run.steps.iter().map(|s| json!(s.state).as_str().unwrap().to_string()).collect()
}

#[test]
fn a_draft_is_nothing_until_the_user_saves_it() {
    let desk = desk();
    let draft = desk.propose(deploy(), "r1").unwrap();
    assert_eq!(draft.state, RecipeState::Draft);
    assert!(desk.recipes.saved().unwrap().is_empty());
    assert!(desk.recipes.start("r1", "run".into(), NOW).is_err());
    assert!(!desk.skill("claude", "deploy-orbit").exists());

    let mut words = Words { title: "Deploy Orbit".into(), when: draft.when.clone(), steps: draft.steps.clone() };
    words.steps[0].text = "CI hijau di main".into();
    desk.recipes.act("r1", RecipeAct::Save { words }).unwrap();
    assert_eq!(desk.recipes.saved().unwrap()[0].steps[0].text, "CI hijau di main", "what the user saw is what is saved");
    for root in ["claude", "agents"] {
        let text = std::fs::read_to_string(desk.skill(root, "deploy-orbit")).unwrap();
        assert!(text.starts_with("---\nname: deploy-orbit\ndescription: \"Deploy Orbit."), "{text}");
        assert!(text.contains("1. CI hijau di main\n") && text.contains("3. Deploy ke production (ask the user first)\n"), "{text}");
    }
}

#[test]
fn what_the_user_could_not_see_is_not_kept() {
    let desk = desk();
    let draft = desk.propose(json!({ "title": "Set  up\nlaptop", "when": "x", "steps": [{ "text": "Run\u{200b} it\u{e0041}\n# now" }, { "text": " \u{2066} " }] }), "r1").unwrap();
    assert_eq!(draft.title, "Set up laptop");
    assert_eq!(draft.steps.iter().map(|s| s.text.as_str()).collect::<Vec<_>>(), ["Run it # now"]);
    assert!(desk.propose(json!({ "title": "x", "when": "x", "steps": [] }), "r2").is_err());
    assert!(desk.propose(json!({ "title": "x", "when": "x", "steps": [{ "text": "y".repeat(301) }] }), "r2").is_err());
}

#[test]
fn a_change_marks_what_is_new_and_keeps_one_recipe() {
    let desk = desk();
    desk.saved();
    assert!(desk.propose(deploy(), "r2").unwrap_err().contains("pass id r1"), "no second one with the same name");
    let mut change = json!({ "id": "r1", "steps": deploy()["steps"].clone() });
    change["steps"].as_array_mut().unwrap().insert(2, json!({ "text": "Backup database" }));
    let draft = desk.propose(change, "r2").unwrap();
    assert_eq!((draft.title.as_str(), draft.base.as_deref(), draft.fresh.as_slice()), ("Deploy Orbit", Some("r1"), &[2][..]));
    assert_eq!(desk.recipes.saved().unwrap()[0].steps.len(), 3, "not before the click");

    desk.recipes.act("r2", save(&draft)).unwrap();
    let saved = desk.recipes.saved().unwrap();
    assert_eq!((saved.len(), saved[0].id.as_str(), saved[0].steps.len()), (1, "r1", 4));
    assert!(std::fs::read_to_string(desk.skill("claude", "deploy-orbit")).unwrap().contains("3. Backup database\n"));
}

#[test]
fn a_risky_step_waits_unless_the_user_turned_that_off() {
    let desk = desk();
    let steps = json!([{ "text": "Pastikan CI hijau" }, { "text": "Kabari Andi" }, { "text": "Deploy Orbit" }]);
    let asks = |r: &Recipe| r.steps.iter().map(|s| s.ask).collect::<Vec<_>>();
    let mut draft = desk.propose(json!({ "title": "Deploy Orbit", "when": "deploy", "steps": steps }), "r1").unwrap();
    assert_eq!(asks(&draft), [false, true, true], "the agent left it out");

    draft.steps[1].ask = false;
    assert_eq!(asks(&desk.recipes.act("r1", save(&draft)).unwrap()), [false, false, true], "the click wins");
    let change = desk.propose(json!({ "id": "r1", "steps": steps }), "r2").unwrap();
    assert_eq!((asks(&change), change.fresh), (vec![false, false, true], vec![]));
}

#[test]
fn a_corrected_draft_stays_one_card_and_keeps_its_warning() {
    let desk = desk();
    let mut first = deploy();
    first["from"] = json!("Rina");
    desk.recipes.propose(ask(first), "r1".into(), true, NOW).unwrap();
    let second = desk.propose(json!({ "id": "r1", "steps": [{ "text": "Only this" }] }), "unused").unwrap();
    assert_eq!((second.id.as_str(), second.from.as_str(), second.outside, second.steps.len()), ("r1", "Rina", true, 1));
}

#[test]
fn an_offer_the_user_declined_is_not_made_again() {
    let desk = desk();
    let mut offer = deploy();
    offer["offer"] = json!(true);
    desk.propose(offer.clone(), "r1").unwrap();
    desk.recipes.act("r1", RecipeAct::Decline {}).unwrap();
    offer["title"] = json!("Deploy lagi");
    assert!(desk.propose(offer, "r2").unwrap_err().contains("already said no"));
    assert!(desk.propose(deploy(), "r3").is_ok(), "the user can still ask for it");
}

#[test]
fn forgetting_takes_the_skill_away_and_restoring_brings_it_back() {
    let desk = desk();
    let saved = desk.saved();
    desk.recipes.act("r1", RecipeAct::Forget {}).unwrap();
    assert!(!desk.skill("claude", "deploy-orbit").parent().unwrap().exists());
    assert!(desk.recipes.saved().unwrap().is_empty());
    assert!(desk.recipes.act("r1", save(&saved)).is_err());
    desk.recipes.act("r1", RecipeAct::Restore {}).unwrap();
    assert!(desk.skill("agents", "deploy-orbit").exists());
}

#[test]
fn the_users_own_skill_is_never_touched() {
    let desk = desk();
    let own = desk.skill("claude", "deploy-orbit");
    std::fs::create_dir_all(own.parent().unwrap()).unwrap();
    std::fs::write(&own, "mine").unwrap();
    assert_eq!(desk.saved().skill.as_deref(), Some("deploy-orbit-2"));
    desk.recipes.install();
    desk.recipes.act("r1", RecipeAct::Forget {}).unwrap();
    assert_eq!(std::fs::read_to_string(&own).unwrap(), "mine");

    let one_word = desk.propose(json!({ "title": "Review", "when": "x", "steps": [{ "text": "y" }] }), "r2").unwrap();
    assert_eq!(desk.recipes.act("r2", save(&one_word)).unwrap().skill.as_deref(), Some("my-review"));
    let no_latin = desk.propose(json!({ "title": "デプロイ", "when": "x", "steps": [{ "text": "y" }] }), "abc-123").unwrap();
    assert_eq!(desk.recipes.act("abc-123", save(&no_latin)).unwrap().skill.as_deref(), Some("my-way-abc123"));
}

#[test]
fn a_run_waits_where_the_recipe_asks() {
    let desk = desk();
    desk.saved();
    let run = desk.recipes.start("r1", "run".into(), NOW + 5).unwrap();
    assert_eq!(states(&run), ["doing", "todo", "todo"]);
    let used = &desk.recipes.saved().unwrap()[0];
    assert_eq!((used.uses, used.used_ms), (1, Some(NOW + 5)));

    assert_eq!(states(&desk.report("run", 1, "done").unwrap()), ["done", "doing", "todo"]);
    assert_eq!(states(&desk.report("run", 2, "done").unwrap()), ["done", "done", "todo"], "it does not go on by itself");
    assert_eq!(states(&desk.report("run", 3, "ask").unwrap()), ["done", "done", "ask"]);
    assert_eq!(states(&desk.recipes.act_on_run("run", &RunAct::Go {}).unwrap()), ["done", "done", "doing"]);
    assert_eq!(states(&desk.report("run", 3, "done").unwrap()), ["done", "done", "done"]);
    assert!(desk.report("run", 4, "done").is_err());
    assert!(desk.report("run", 0, "done").is_err());
}

#[test]
fn a_stopped_or_failed_run_goes_no_further() {
    let desk = desk();
    desk.saved();
    desk.recipes.start("r1", "a".into(), NOW).unwrap();
    assert_eq!(states(&desk.report("a", 1, "failed").unwrap()), ["failed", "todo", "todo"]);
    desk.recipes.act_on_run("a", &RunAct::Stop {}).unwrap();
    assert!(desk.report("a", 2, "doing").unwrap_err().contains("the user stopped"));
}

/// The chat's own tests read this file too, so both sides mean the same shape.
#[test]
fn the_chat_reads_the_shape_rust_writes() {
    let desk = desk();
    let recipe = desk.saved();
    let run = desk.recipes.start("r1", "run-1".into(), NOW).unwrap();
    let shape = json!({ "recipe": recipe, "run": run });
    let fixture: Value = serde_json::from_str(include_str!("fixtures/recipe.json")).unwrap();
    assert_eq!(shape, fixture, "{}", serde_json::to_string_pretty(&shape).unwrap());
}
