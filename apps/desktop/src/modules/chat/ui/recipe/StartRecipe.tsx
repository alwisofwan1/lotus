"use client";
import { useContext, useState } from "react";
import { recipeFor, type Recipe } from "../../domain/recipe/recipe";
import { recipeText } from "../../domain/recipe/words";
import { useRecipes } from "../../runtime/recipe-client";
import { TurnActionsContext } from "../ChatTurnActions";

/** On the day of something the user taught how to do: one click starts it their way. */
export function StartRecipe({ task, lang }: { task: string; lang: Recipe["lang"] }) {
  const { recipes } = useRecipes();
  const say = useContext(TurnActionsContext)?.say;
  const [begun, setBegun] = useState(false);
  const recipe = recipeFor(task, recipes ?? []);
  if (!recipe || !say) return null;
  const text = recipeText(lang);
  const begin = () => {
    setBegun(true);
    // The chat itself says why a message did not go.
    say(text.beginSaid(recipe.title)).catch(() => setBegun(false));
  };
  return (
    <button type="button" className="story-pill" disabled={begun} onClick={begin}>
      {text.begin}
    </button>
  );
}
