"use client";
import "@/styles/lotusbot-story.css";
import "@/styles/lotusbot-recipe.css";
import type { TouchedRecipes } from "../../domain/recipe/recipe";
import { recipeText } from "../../domain/recipe/words";
import { useRecipes } from "../../runtime/recipe-client";
import { ErrandError } from "../errand/ErrandLine";
import { RecipeDraft } from "./RecipeDraft";
import { RecipeList } from "./RecipeList";
import { RecipeSteps } from "./RecipeSteps";

/** Under a reply that drafted, listed or followed the user's ways of working (ADR-0074). */
export function RecipeCards({ touched, live = false }: { touched: TouchedRecipes; live?: boolean }) {
  return (
    <div className="story-body recipe-cards">
      {touched.runs.map((id) => (
        <RecipeSteps key={id} id={id} live={live} />
      ))}
      {touched.drafts.length > 0 && <Drafts ids={touched.drafts} />}
      {touched.list.length > 0 && <Listed ids={touched.list} />}
    </div>
  );
}

function Drafts({ ids }: { ids: string[] }) {
  const { recipes, busy, error, act } = useRecipes(ids);
  return (
    <>
      {recipes?.map((recipe) => <RecipeDraft key={recipe.id} recipe={recipe} busy={busy} act={(what) => act(recipe.id, what)} />)}
      <ErrandError error={error} />
    </>
  );
}

function Listed({ ids }: { ids: string[] }) {
  const { recipes, busy, error, act } = useRecipes(ids);
  return (
    <>
      {recipes && recipes.length > 0 && <RecipeList recipes={recipes} text={recipeText(recipes[0].lang)} busy={busy} act={act} />}
      <ErrandError error={error} />
    </>
  );
}
