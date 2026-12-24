//! A **Recipe**: a way of working the user taught once (ADR-0074). An agent may only write a
//! draft; the user's click saves it, with the words they saw. A saved one is also a skill
//! ([`skill`]), so any agent can follow it, and [`run`] keeps where one use of it is.

pub mod run;
pub mod shelf;
pub mod skill;
mod wait;

use serde::{Deserialize, Serialize};

use crate::watch::story::Lang;

pub use run::{Run, RunAct, StepReport};
pub use shelf::Recipes;

const MAX_STEPS: usize = 20;
const MAX_STEP: usize = 300;
const MAX_TITLE: usize = 60;
const MAX_WHEN: usize = 80;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub text: String,
    /// Waits for the user's go each time.
    #[serde(default)]
    pub ask: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecipeState {
    /// Shown to the user, not theirs yet.
    Draft,
    Saved,
    /// The user said no to the draft.
    Declined,
    /// Was saved; can come back.
    Forgotten,
}

/// What the user reads on the card, and what a save writes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Words {
    #[serde(default)]
    pub title: String,
    /// What the user says to start it.
    #[serde(default)]
    pub when: String,
    pub steps: Vec<Step>,
}

/// The chat reads this shape too: `src/modules/chat/domain/recipe/recipe.ts`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    pub id: String,
    pub title: String,
    pub when: String,
    pub steps: Vec<Step>,
    pub lang: Lang,
    pub state: RecipeState,
    /// Whose steps these are, when not the user's own.
    pub from: String,
    /// The agent had read text from outside Lotus when it wrote them.
    pub outside: bool,
    /// The user did not ask for it; the agent offered.
    pub offer: bool,
    /// The saved recipe this draft changes.
    pub base: Option<String>,
    /// Steps of a change that the saved one does not have, by index.
    pub fresh: Vec<usize>,
    /// Its skill's folder name, given once at the first save.
    pub skill: Option<String>,
    pub uses: u32,
    pub used_ms: Option<i64>,
    pub created_ms: i64,
}

/// What an agent asks to put on a card.
#[derive(Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Proposal {
    /// A saved recipe to change, or a draft to correct.
    pub id: Option<String>,
    pub title: String,
    pub when: String,
    pub steps: Vec<Step>,
    pub lang: Lang,
    pub from: String,
    pub offer: bool,
}

/// The user's click.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum RecipeAct {
    /// Exactly the words on their screen, so a draft that changed meanwhile is never saved unseen.
    Save { words: Words },
    Decline {},
    Forget {},
    Restore {},
}

/// Drawn as nothing, so the user could not see them on the card: control, zero-width, direction
/// and tag characters.
fn unseen(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{180e}' | '\u{200b}'..='\u{200f}'
            | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{3164}' | '\u{feff}' | '\u{ffa0}' | '\u{e0000}'..='\u{e0fff}')
}

/// One line of only what can be seen.
fn line(text: &str) -> String {
    let spaced: String = text.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).filter(|c| !unseen(*c)).collect();
    spaced.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

fn named(what: &str, text: &str, max: usize) -> Result<String, String> {
    let text = line(text);
    match text.chars().count() {
        0 => Err(format!("{what} is empty")),
        n if n > max => Err(format!("{what} is {n} characters; the most is {max}")),
        _ => Ok(text),
    }
}

impl Words {
    pub fn checked(&self) -> Result<Self, String> {
        let steps = self
            .steps
            .iter()
            .filter(|s| !line(&s.text).is_empty())
            .map(|s| Ok(Step { text: named("a step", &s.text, MAX_STEP)?, ask: s.ask }))
            .collect::<Result<Vec<_>, String>>()?;
        match steps.len() {
            0 => return Err("give at least one step".into()),
            n if n > MAX_STEPS => return Err(format!("{n} steps are too many; the most is {MAX_STEPS}")),
            _ => {}
        }
        Ok(Self { title: named("the title", &self.title, MAX_TITLE)?, when: named("when to use it", &self.when, MAX_WHEN)?, steps })
    }
}

impl Recipe {
    fn take(&mut self, words: Words) {
        (self.title, self.when, self.steps) = (words.title, words.when, words.steps);
    }

    fn is_named(&self, title: &str) -> bool {
        self.title.to_lowercase() == line(title).to_lowercase()
    }
}
