"use client";
import { useEffect, useState } from "react";
import { listChatModels, type ChatModel } from "@/modules/chat/runtime/chat-runtime-client";
import { SettingSelectRow } from "../components/SettingSelectRow";
import { SettingsFileSection } from "../components/SettingsFileSection";
import { SettingsSection } from "../components/SettingsSection";
import { DEFAULT_MEMORY_CAP_KB, MEMORY_CAP_CHOICES } from "@/modules/chat/domain/lotusbot-memory";
import { SettingRow } from "../components/SettingsGroup";
import { LotusBotErrandsSection } from "./LotusBotErrandsSection";
import { LotusBotMemorySection } from "./LotusBotMemorySection";
import { LotusBotMorningSection } from "./LotusBotMorningSection";
import { LotusBotProfileSection } from "./LotusBotProfileSection";
import { LotusBotRecipesSection } from "./LotusBotRecipesSection";
import { LotusBotSoulSection } from "./LotusBotSoulSection";
import { LotusBotWatchSection } from "./LotusBotWatchSection";

/** ADR-0070 §14: the default number of LotusBot's threads that run at once. */
const DEFAULT_MAX_RUNNING = 3;
const RUNNING_CHOICES = [1, 2, 3, 4, 5, 6, 8];

/**
 * Settings › LotusBot (#382): the model and effort it runs on, applied on its next message, how
 * many of the threads it starts may run at once, and how large its Memory may grow (#386). Saved to
 * settings.json (`lotusbot.*`), read by Rust.
 */
export function LotusBotSection() {
  const [models, setModels] = useState<ChatModel[]>([]);
  useEffect(() => {
    listChatModels("claude").then(setModels, () => setModels([]));
  }, []);
  return (
    <SettingsFileSection>
      {(settings, update) => {
        const bot = settings.lotusbot ?? {};
        const model = bot.model ?? "";
        const efforts = models.find((m) => m.value === model)?.efforts ?? [];
        const save = (patch: Partial<NonNullable<typeof settings.lotusbot>>) => update({ lotusbot: { ...bot, ...patch } });
        const capKb = bot.memoryCapKb ?? DEFAULT_MEMORY_CAP_KB;
        return (
          <div className="flex flex-col gap-6">
            <LotusBotSoulSection />
            <LotusBotProfileSection />
            <LotusBotMemorySection capKb={capKb} />
            <LotusBotMorningSection />
            <LotusBotWatchSection />
            <LotusBotErrandsSection />
            <LotusBotRecipesSection />
            <SettingsSection label="Runs on" description="Claude. A change applies from LotusBot's next message.">
              <SettingSelectRow
                title="Model"
                selectLabel="LotusBot model"
                options={[{ value: "", label: "Claude's default" }, ...models.map((m) => ({ value: m.value, label: m.displayName }))]}
                value={model}
                // A new model may not take the old effort.
                onChange={(next) => save({ model: next || undefined, effort: undefined })}
              />
              <SettingSelectRow
                title="Effort"
                selectLabel="LotusBot effort"
                options={[{ value: "", label: "The model's default" }, ...efforts.map((e) => ({ value: e, label: e }))]}
                value={bot.effort ?? ""}
                disabled={efforts.length === 0}
                onChange={(next) => save({ effort: next || undefined })}
              />
            </SettingsSection>
            <SettingsSection label="Limits">
              <SettingSelectRow
                title="Threads running at once"
                description="Chats LotusBot starts. More wait their turn and start when one finishes."
                selectLabel="LotusBot threads running at once"
                options={RUNNING_CHOICES.map((n) => ({ value: String(n), label: n === DEFAULT_MAX_RUNNING ? `${n} (default)` : String(n) }))}
                value={String(bot.maxRunning ?? DEFAULT_MAX_RUNNING)}
                onChange={(next) => save({ maxRunning: Number(next) })}
              />
              <SettingRow label="Memory size" description="Bigger remembers more, but every message costs a little more.">
                <div className="ui-seg" role="group" aria-label="Memory size">
                  {MEMORY_CAP_CHOICES.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="ui-seg-btn"
                      aria-pressed={capKb === n}
                      onClick={() => save({ memoryCapKb: n === DEFAULT_MEMORY_CAP_KB ? undefined : n })}
                    >
                      {n} KB
                    </button>
                  ))}
                </div>
              </SettingRow>
            </SettingsSection>
          </div>
        );
      }}
    </SettingsFileSection>
  );
}
