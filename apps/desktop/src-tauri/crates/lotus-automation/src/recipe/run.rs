//! One use of a recipe: which step it is at. The agent reports, the user lets a waiting step go
//! on or stops it. It is a record for the user, not a lock: risky tools keep their own card.

use serde::{Deserialize, Serialize};

use super::{line, Recipe};
use crate::watch::story::Lang;

const MAX_NOTE: usize = 160;
const MAX_GO: usize = 40;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StepState {
    Todo,
    Doing,
    /// Waits for the user's go.
    Ask,
    Done,
    Failed,
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RunStep {
    pub text: String,
    pub ask: bool,
    pub state: StepState,
    /// What came of it, in a few words.
    pub note: String,
    /// On its button while it waits; empty: the chat's own word.
    pub go: String,
}

/// The chat reads this shape too: `src/modules/chat/domain/recipe/recipe.ts`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub recipe: String,
    pub title: String,
    pub lang: Lang,
    pub steps: Vec<RunStep>,
    /// The user stopped it.
    pub stopped: bool,
    pub started_ms: i64,
}

/// What the agent says of one step, counted from 1.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StepReport {
    pub run: String,
    pub step: usize,
    pub state: StepState,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub go: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum RunAct {
    /// Lets the step that waits go on.
    Go {},
    Stop {},
}

fn cut(text: &str, max: usize) -> String {
    let text = line(text);
    if text.chars().count() <= max {
        return text;
    }
    text.chars().take(max - 1).chain(['…']).collect()
}

impl Run {
    pub(super) fn of(recipe: &Recipe, id: String, now_ms: i64) -> Self {
        let steps = recipe.steps.iter().map(|s| RunStep { text: s.text.clone(), ask: s.ask, state: StepState::Todo, note: String::new(), go: String::new() });
        let mut run = Self { id, recipe: recipe.id.clone(), title: recipe.title.clone(), lang: recipe.lang, steps: steps.collect(), stopped: false, started_ms: now_ms };
        run.advance();
        run
    }

    /// The next step is under way as soon as those before it are settled, unless it asks first.
    fn advance(&mut self) {
        let settled = |s: &RunStep| matches!(s.state, StepState::Done | StepState::Failed | StepState::Skipped);
        if let Some(next) = self.steps.iter_mut().find(|s| !settled(s)) {
            if next.state == StepState::Todo && !next.ask {
                next.state = StepState::Doing;
            }
        }
    }

    pub(super) fn report(&mut self, report: &StepReport) -> Result<(), String> {
        if self.stopped {
            return Err("the user stopped this run: do nothing more of it unless they ask again".into());
        }
        let count = self.steps.len();
        let step = report.step.checked_sub(1).and_then(|i| self.steps.get_mut(i)).ok_or(format!("there is no step {}; they are 1 to {count}", report.step))?;
        step.state = report.state;
        step.note = cut(&report.note, MAX_NOTE);
        step.go = cut(&report.go, MAX_GO);
        if report.state != StepState::Failed {
            self.advance();
        }
        Ok(())
    }

    pub(super) fn act(&mut self, act: &RunAct) {
        match act {
            RunAct::Stop {} => self.stopped = true,
            // Already on its way (the agent was faster, or a second click): nothing to do.
            RunAct::Go {} => {
                if let Some(step) = self.steps.iter_mut().find(|s| s.state == StepState::Ask) {
                    step.state = StepState::Doing;
                    step.note.clear();
                }
            }
        }
    }
}
