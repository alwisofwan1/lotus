"use client";
import "@/styles/lotusbot-story.css";
import { recipeText } from "@/modules/chat/domain/recipe/words";
import { useRecipes } from "@/modules/chat/runtime/recipe-client";
import { RecipeList } from "@/modules/chat/ui/recipe/RecipeList";
import { SettingRow } from "../components/SettingsGroup";
import { SettingsSection } from "../components/SettingsSection";

/** Settings › LotusBot › Your ways (ADR-0074, mockups/lotusbot-teach.html): the list the chat shows too. */
export function LotusBotRecipesSection() {
  const { recipes, busy, error, act } = useRecipes();
  return (
    <SettingsSection
      label="Your ways"
      description="Steps you taught once. Every agent on this computer can follow them, because Lotus also keeps each one as a skill."
    >
      {recipes && recipes.length > 0 ? (
        <div className="px-4 py-1">
          <RecipeList recipes={recipes} text={recipeText("en")} busy={busy} act={act} />
        </div>
      ) : (
        !error && recipes && <SettingRow label="Nothing yet. Tell LotusBot: “Remember how I deploy. First check CI, then…”" muted />
      )}
      {error && <SettingRow label={<span role="alert">{error}</span>} muted />}
    </SettingsSection>
  );
}
