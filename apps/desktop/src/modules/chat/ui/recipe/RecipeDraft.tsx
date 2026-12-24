"use client";
import { useState } from "react";
import type { Recipe, RecipeAct } from "../../domain/recipe/recipe";
import { recipeText, type RecipeText } from "../../domain/recipe/words";
import { useRecipes } from "../../runtime/recipe-client";
import { ErrandError, LinkButton } from "../errand/ErrandLine";
import { RecipeEditor } from "./RecipeEditor";
import { RecipeList } from "./RecipeList";

/** What an agent understood of the user's way. Nothing is theirs until they click Save. */
export function RecipeDraft({ recipe, busy, act }: { recipe: Recipe; busy: boolean; act: (act: RecipeAct) => Promise<boolean> }) {
  const [looked, setLooked] = useState(false);
  const [all, setAll] = useState(false);
  const text = recipeText(recipe.lang);
  switch (recipe.state) {
    case "declined":
      return (
        <p className="story-soft" role="status">
          {recipe.offer ? text.offerDeclined : text.notSaved}
        </p>
      );
    case "forgotten":
      return (
        <p className="story-soft" role="status">
          {text.forgotten} <LinkButton disabled={busy} onClick={() => void act({ type: "restore" })}>{text.restore}</LinkButton>
        </p>
      );
    case "saved":
      return (
        <>
          <p className="story-done" role="status">
            <b>{text.saved}</b> {text.nextTime(recipe.when)}
          </p>
          {all ? <AllRecipes text={text} /> : <LinkButton onClick={() => setAll(true)}>{text.seeAll}</LinkButton>}
        </>
      );
    case "draft":
      if (recipe.offer && !looked) {
        return (
          <>
            <p className="story-soft">{text.offer(recipe.when)}</p>
            <div className="story-picks">
              <button type="button" className="story-pill" disabled={busy} onClick={() => setLooked(true)}>
                {text.look}
              </button>
              <button type="button" className="story-pill" disabled={busy} onClick={() => void act({ type: "decline" })}>
                {text.noNeed}
              </button>
            </div>
          </>
        );
      }
      return (
        <RecipeEditor
          // A draft the agent corrected starts again with its new words.
          key={JSON.stringify([recipe.title, recipe.when, recipe.steps])}
          recipe={recipe}
          text={text}
          busy={busy}
          save={recipe.base ? text.saveChange : text.save}
          leave={text.dont}
          onSave={(words) => void act({ type: "save", words })}
          onLeave={() => void act({ type: "decline" })}
        />
      );
  }
}

function AllRecipes({ text }: { text: RecipeText }) {
  const { recipes, busy, error, act } = useRecipes();
  return (
    <>
      {recipes && <RecipeList recipes={recipes} text={text} busy={busy} act={act} />}
      <ErrandError error={error} />
    </>
  );
}
