"use client";
import "@/styles/lotusbot-recipe.css";
import { useState } from "react";
import type { Recipe, RecipeAct } from "../../domain/recipe/recipe";
import { recipeNote, type RecipeText } from "../../domain/recipe/words";
import { LinkButton } from "../errand/ErrandLine";
import { useNow } from "../story/use-now";
import { RecipeEditor } from "./RecipeEditor";

/** Every way the user taught. In the chat and in Settings. */
export function RecipeList({ recipes, text, busy, act }: {
  recipes: Recipe[];
  text: RecipeText;
  busy: boolean;
  act: (id: string, act: RecipeAct) => Promise<boolean>;
}) {
  const now = useNow();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <ul className="recipe-list">
      {recipes.map((recipe) => (
        <li key={recipe.id} data-forgotten={recipe.state === "forgotten" || undefined}>
          {recipe.state === "forgotten" ? (
            <>
              <span role="status">{text.forgotten}</span>
              <LinkButton disabled={busy} onClick={() => void act(recipe.id, { type: "restore" })}>
                {text.restore}
              </LinkButton>
            </>
          ) : editing === recipe.id ? (
            <div className="recipe-edit">
              <RecipeEditor
                recipe={recipe}
                text={text}
                busy={busy}
                save={text.saveChange}
                leave={text.cancel}
                onSave={(words) => void act(recipe.id, { type: "save", words }).then((ok) => ok && setEditing(null))}
                onLeave={() => setEditing(null)}
              />
            </div>
          ) : (
            <>
              <span>
                {recipe.title}
                <small>{recipeNote(recipe, text, now)}</small>
              </span>
              <span className="story-links">
                <LinkButton disabled={busy} onClick={() => setEditing(recipe.id)}>
                  {text.change}
                </LinkButton>
                <LinkButton disabled={busy} onClick={() => void act(recipe.id, { type: "forget" })}>
                  {text.forget}
                </LinkButton>
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
