//! Every recipe the user has, and what may happen to one. The host has one [`Recipes`]; its lock
//! makes a read and the write after it one step.

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use super::run::{Run, RunAct, StepReport};
use super::{line, skill, wait, Proposal, Recipe, RecipeAct, RecipeState, Words};
use crate::Store;

pub struct Recipes {
    store: Arc<Store>,
    /// The skill folders to write a saved recipe in, one per kind of agent.
    skills: Vec<PathBuf>,
    turn: Mutex<()>,
}

fn said(e: crate::Error) -> String {
    e.to_string()
}

impl Recipes {
    pub fn new(store: Arc<Store>, skills: Vec<PathBuf>) -> Self {
        Self { store, skills, turn: Mutex::new(()) }
    }

    fn lock(&self) -> MutexGuard<'_, ()> {
        self.turn.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The user's own, the last used first.
    pub fn saved(&self) -> Result<Vec<Recipe>, String> {
        let mut saved = self.store.recipes_in(RecipeState::Saved).map_err(said)?;
        // A change that was saved lives on in the recipe it changed.
        saved.retain(|r| r.base.is_none());
        saved.sort_by_key(|r| std::cmp::Reverse(r.used_ms.unwrap_or(r.created_ms)));
        Ok(saved)
    }

    pub fn get(&self, id: &str) -> Result<Option<Recipe>, String> {
        self.store.recipe(id).map_err(said)
    }

    fn need(&self, id: &str) -> Result<Recipe, String> {
        self.get(id)?.ok_or_else(|| "there is no way of working with that id; see lotus_recipe_list".into())
    }

    fn put(&self, recipe: &Recipe) -> Result<(), String> {
        self.store.put_recipe(recipe).map_err(said)
    }

    /// An agent's draft. Nothing is saved until the user's click ([`Self::act`]).
    /// `new_id` names it when it is a new one; `outside`: the agent had read text from elsewhere.
    pub fn propose(&self, mut ask: Proposal, new_id: String, outside: bool, now_ms: i64) -> Result<Recipe, String> {
        let _turn = self.lock();
        let earlier = ask.id.as_deref().map(|id| self.need(id)).transpose()?;
        if let Some(earlier) = &earlier {
            for (new, old) in [(&mut ask.title, &earlier.title), (&mut ask.when, &earlier.when)] {
                if new.trim().is_empty() {
                    new.clone_from(old);
                }
            }
        }
        let words = Words { title: ask.title, when: ask.when, steps: ask.steps }.checked()?;
        let mut draft = match earlier {
            Some(open) if open.state == RecipeState::Draft => open,
            Some(saved) if saved.state == RecipeState::Saved => {
                // A change that was already saved: go on from the recipe itself.
                let base = saved.base.clone().unwrap_or(saved.id);
                Recipe { id: new_id, base: Some(base), state: RecipeState::Draft, skill: None, from: String::new(), outside: false, created_ms: now_ms, ..saved }
            }
            Some(_) => return Err("the user did not keep that one; leave out `id` to show a new one".into()),
            None => {
                if let Some(same) = self.saved()?.iter().find(|r| r.is_named(&words.title)) {
                    return Err(format!("the user already has \"{}\"; pass id {} to change it", same.title, same.id));
                }
                if ask.offer && self.was_declined(&words)? {
                    return Err("the user already said no to this offer; do not offer it again".into());
                }
                Recipe {
                    id: new_id,
                    title: String::new(),
                    when: String::new(),
                    steps: vec![],
                    lang: ask.lang,
                    state: RecipeState::Draft,
                    from: String::new(),
                    outside: false,
                    offer: ask.offer,
                    base: None,
                    fresh: vec![],
                    skill: None,
                    uses: 0,
                    used_ms: None,
                    created_ms: now_ms,
                }
            }
        };
        draft.lang = ask.lang;
        // A corrected draft still comes from where it came from.
        if !line(&ask.from).is_empty() {
            draft.from = line(&ask.from);
        }
        draft.outside |= outside;
        draft.take(words);
        let old = draft.base.as_deref().map(|base| self.need(base)).transpose()?.map(|base| base.steps);
        for step in &mut draft.steps {
            // One the user saved without the wait stays as they left it.
            let chosen = old.as_ref().is_some_and(|old| old.contains(step));
            step.ask |= !chosen && wait::needs_go(&step.text);
        }
        draft.fresh = match &old {
            Some(old) => (0..draft.steps.len()).filter(|i| !old.contains(&draft.steps[*i])).collect(),
            None => vec![],
        };
        self.put(&draft)?;
        Ok(draft)
    }

    fn was_declined(&self, words: &Words) -> Result<bool, String> {
        let declined = self.store.recipes_in(RecipeState::Declined).map_err(said)?;
        Ok(declined.iter().any(|r| r.offer && (r.is_named(&words.title) || r.when.to_lowercase() == words.when.to_lowercase())))
    }

    /// The user's click. The answer is the recipe that was clicked, as it now is.
    pub fn act(&self, id: &str, act: RecipeAct) -> Result<Recipe, String> {
        use RecipeState::{Declined, Draft, Forgotten, Saved};
        let _turn = self.lock();
        let mut recipe = self.need(id)?;
        match (act, recipe.state) {
            (RecipeAct::Save { words }, Draft | Saved) => {
                recipe.take(words.checked()?);
                recipe.state = Saved;
                if let Some(base) = &recipe.base {
                    let mut kept = self.need(base)?;
                    (kept.title, kept.when, kept.steps) = (recipe.title.clone(), recipe.when.clone(), recipe.steps.clone());
                    kept.state = Saved;
                    self.publish(&mut kept)?;
                    self.put(&recipe)?;
                } else {
                    self.publish(&mut recipe)?;
                }
            }
            (RecipeAct::Decline {}, Draft) => {
                recipe.state = Declined;
                self.put(&recipe)?;
            }
            (RecipeAct::Restore {}, Forgotten) => {
                recipe.state = Saved;
                self.publish(&mut recipe)?;
            }
            (RecipeAct::Forget {}, Saved) => {
                if let Some(name) = &recipe.skill {
                    skill::remove(&recipe, name, &self.skills)?;
                }
                recipe.state = Forgotten;
                self.put(&recipe)?;
            }
            // The same click twice.
            (RecipeAct::Decline {}, Declined) | (RecipeAct::Restore {}, Saved) | (RecipeAct::Forget {}, Forgotten) => {}
            _ => return Err("this one can no longer be changed here".into()),
        }
        Ok(recipe)
    }

    /// Writes the skill, then keeps the recipe: one that could not be written is not "saved".
    fn publish(&self, recipe: &mut Recipe) -> Result<(), String> {
        let name = match &recipe.skill {
            Some(name) if skill::is_free(recipe, name, &self.skills) => name.clone(),
            // Another skill took the name while this one was forgotten.
            _ => skill::free_name(recipe, &self.skills),
        };
        skill::write(recipe, &name, &self.skills)?;
        recipe.skill = Some(name);
        self.put(recipe)
    }

    /// Writes every saved one's skill again, so an update of Lotus updates their text.
    pub fn install(&self) {
        let _turn = self.lock();
        for mut recipe in self.saved().unwrap_or_default() {
            if let Err(e) = self.publish(&mut recipe) {
                eprintln!("[recipe] {} was not written as a skill: {e}", recipe.id);
            }
        }
    }

    pub fn start(&self, id: &str, run_id: String, now_ms: i64) -> Result<Run, String> {
        let _turn = self.lock();
        let mut recipe = self.need(id)?;
        if recipe.state != RecipeState::Saved || recipe.base.is_some() {
            return Err("only a saved way of working can start; see lotus_recipe_list".into());
        }
        let run = Run::of(&recipe, run_id, now_ms);
        self.store.put_run(&run).map_err(said)?;
        recipe.uses += 1;
        recipe.used_ms = Some(now_ms);
        self.put(&recipe)?;
        Ok(run)
    }

    pub fn run(&self, id: &str) -> Result<Option<Run>, String> {
        self.store.recipe_run(id).map_err(said)
    }

    fn change_run(&self, id: &str, change: impl FnOnce(&mut Run) -> Result<(), String>) -> Result<Run, String> {
        let _turn = self.lock();
        let mut run = self.run(id)?.ok_or("there is no run with that id; lotus_recipe_start gives one")?;
        change(&mut run)?;
        self.store.put_run(&run).map_err(said)?;
        Ok(run)
    }

    pub fn report(&self, report: &StepReport) -> Result<Run, String> {
        self.change_run(&report.run, |run| run.report(report))
    }

    pub fn act_on_run(&self, id: &str, act: &RunAct) -> Result<Run, String> {
        self.change_run(id, |run| {
            run.act(act);
            Ok(())
        })
    }
}
