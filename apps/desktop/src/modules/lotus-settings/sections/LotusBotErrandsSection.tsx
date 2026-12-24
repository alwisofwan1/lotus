"use client";
import "@/styles/lotusbot-story.css";
import { errandWords } from "@/modules/chat/domain/errand/words";
import { useErrands } from "@/modules/chat/runtime/errand-client";
import { ErrandList } from "@/modules/chat/ui/errand/ErrandList";
import { SettingRow } from "../components/SettingsGroup";
import { SettingsSection } from "../components/SettingsSection";

/**
 * Settings › LotusBot › Reminders (ADR-0072, mockups/lotusbot-dates.html): the same list LotusBot
 * shows when asked what it keeps. New ones are made by a message or in its chat.
 */
export function LotusBotErrandsSection() {
  const { errands, busy, error, act } = useErrands();
  return (
    <SettingsSection
      label="Reminders"
      description="What LotusBot keeps for you: dates people gave you in Slack, and what you asked it to remember. It reminds you while Lotus is open."
    >
      {errands && errands.length > 0 ? (
        <div className="px-4 py-3">
          <ErrandList errands={errands} words={errandWords("en")} busy={busy} act={act} />
        </div>
      ) : (
        !error && errands && <SettingRow label="Nothing yet. Tell LotusBot: “Remind me to test the export on Wednesday.”" muted />
      )}
      {error && <SettingRow label={<span role="alert">{error}</span>} muted />}
    </SettingsSection>
  );
}
