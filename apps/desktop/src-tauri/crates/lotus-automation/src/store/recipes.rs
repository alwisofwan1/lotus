//! The user's ways of working and each use of one (ADR-0074), as JSON bodies shaped by
//! [`crate::recipe`].

use rusqlite::{params, OptionalExtension};
use serde::de::DeserializeOwned;

use super::Store;
use crate::error::Result;
use crate::recipe::{Recipe, RecipeState, Run};

fn word(state: RecipeState) -> &'static str {
    match state {
        RecipeState::Draft => "draft",
        RecipeState::Saved => "saved",
        RecipeState::Declined => "declined",
        RecipeState::Forgotten => "forgotten",
    }
}

fn parse<T: DeserializeOwned>(json: &str) -> Option<T> {
    serde_json::from_str(json).map_err(|e| eprintln!("[automation] a recipe is not readable: {e}")).ok()
}

impl Store {
    pub fn put_recipe(&self, recipe: &Recipe) -> Result<()> {
        self.conn().execute(
            "INSERT INTO recipes (id, state, created_ms, body_json) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(id) DO UPDATE SET state = excluded.state, body_json = excluded.body_json",
            params![recipe.id, word(recipe.state), recipe.created_ms, serde_json::to_string(recipe)?],
        )?;
        Ok(())
    }

    pub fn recipe(&self, id: &str) -> Result<Option<Recipe>> {
        let json: Option<String> = self.conn().query_row("SELECT body_json FROM recipes WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
        Ok(json.and_then(|json| parse(&json)))
    }

    pub fn recipes_in(&self, state: RecipeState) -> Result<Vec<Recipe>> {
        let conn = self.conn();
        let mut stmt = conn.prepare("SELECT body_json FROM recipes WHERE state = ?1 ORDER BY created_ms, id")?;
        let rows: Vec<String> = stmt.query_map(params![word(state)], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(rows.iter().filter_map(|json| parse(json)).collect())
    }

    pub fn put_run(&self, run: &Run) -> Result<()> {
        self.conn().execute(
            "INSERT INTO recipe_runs (id, recipe_id, started_ms, body_json) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(id) DO UPDATE SET body_json = excluded.body_json",
            params![run.id, run.recipe, run.started_ms, serde_json::to_string(run)?],
        )?;
        Ok(())
    }

    pub fn recipe_run(&self, id: &str) -> Result<Option<Run>> {
        let json: Option<String> = self.conn().query_row("SELECT body_json FROM recipe_runs WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
        Ok(json.and_then(|json| parse(&json)))
    }
}
