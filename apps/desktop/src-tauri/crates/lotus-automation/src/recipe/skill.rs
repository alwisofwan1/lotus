//! A saved recipe as a `SKILL.md`, which every agent on this machine reads. Lotus only ever
//! touches a folder whose file carries this recipe's mark; the user's own skills stay as they are.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::json;

use super::Recipe;

const MAX_NAME: usize = 48;

fn mark(id: &str) -> String {
    format!("<!-- lotus-recipe {id} -->")
}

/// "Deploy Orbit" → `deploy-orbit`. One word alone could hide an agent's own command (`review`).
fn folder_name(recipe: &Recipe) -> String {
    let words: String = recipe.title.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { ' ' }).collect();
    let mut name = String::new();
    for word in words.split_whitespace() {
        if name.len() + word.len() >= MAX_NAME {
            break;
        }
        if !name.is_empty() {
            name.push('-');
        }
        name.push_str(word);
    }
    match name.as_str() {
        "" => format!("my-way-{}", recipe.id.chars().filter(char::is_ascii_alphanumeric).take(8).collect::<String>()),
        one if !one.contains('-') => format!("my-{one}"),
        _ => name,
    }
}

/// Whether the folder is free or holds this recipe already.
fn is_ours(dir: &Path, id: &str) -> bool {
    match std::fs::read_to_string(dir.join("SKILL.md")) {
        Ok(text) => text.contains(&mark(id)),
        Err(e) => e.kind() == ErrorKind::NotFound && !dir.exists(),
    }
}

/// Whether no other skill uses the name in any of `roots`.
pub(super) fn is_free(recipe: &Recipe, name: &str, roots: &[PathBuf]) -> bool {
    roots.iter().all(|root| is_ours(&root.join(name), &recipe.id))
}

pub(super) fn free_name(recipe: &Recipe, roots: &[PathBuf]) -> String {
    let base = folder_name(recipe);
    (1..)
        .map(|n| if n == 1 { base.clone() } else { format!("{base}-{n}") })
        .find(|name| is_free(recipe, name, roots))
        .unwrap_or(base)
}

pub(super) fn text(recipe: &Recipe, name: &str) -> String {
    let steps: String = recipe
        .steps
        .iter()
        .enumerate()
        .map(|(i, s)| format!("{}. {}{}\n", i + 1, s.text, if s.ask { " (ask the user first)" } else { "" }))
        .collect();
    let about = format!("{}. The user's own steps for this, saved in Lotus. Use it when the user says \"{}\" or something like it.", recipe.title, recipe.when);
    format!(
        "---\nname: {name}\ndescription: {about}\n---\n\n{mark}\n\n# {title}\n\n\
         The user taught these steps. Follow them in this order, and add none of your own.\n\n{steps}\n\
         ## How\n\n\
         - Call `lotus_recipe_start` with id `{id}` first, and `lotus_recipe_step` after each step: the user sees where you are.\n\
         - If those tools do not exist here, say in one line which step you are at.\n\
         - At \"ask the user first\", stop and wait for their yes before you do that step.\n\
         - If a step fails, stop and tell the user. Do not go on to the next one.\n\n\
         Lotus writes this file again on each start. The user changes the steps in Lotus, Settings › LotusBot.\n",
        about = json!(about),
        mark = mark(&recipe.id),
        title = recipe.title,
        id = recipe.id,
    )
}

pub(super) fn write(recipe: &Recipe, name: &str, roots: &[PathBuf]) -> Result<(), String> {
    for root in roots {
        let dir = root.join(name);
        std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(dir.join("SKILL.md"), text(recipe, name))).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    Ok(())
}

/// Removes only what [`write`] made: a file the user put beside it keeps the folder.
pub(super) fn remove(recipe: &Recipe, name: &str, roots: &[PathBuf]) -> Result<(), String> {
    for dir in roots.iter().map(|root| root.join(name)) {
        if dir.join("SKILL.md").exists() && is_ours(&dir, &recipe.id) {
            std::fs::remove_file(dir.join("SKILL.md")).map_err(|e| format!("{}: {e}", dir.display()))?;
            let _ = std::fs::remove_dir(&dir);
        }
    }
    Ok(())
}
