"use client";

import type { AgentPreset, Automation } from "../services/automation-api";
import { parseAgentRef } from "../services/agent-ref";
import { describeCron } from "../services/format";
import { lotusBotSentence } from "../services/lotusbot-kinds";

export type RecipeTarget = "trigger" | "agent" | "delivery" | "settings";
/** Which word of the sentence, finer than its target: "settings" holds the when, channel and account. */
export type RecipeWord = "when" | "agent" | "where" | "channel" | "starts" | "account";

/**
 * The automation as one sentence. Each underlined word is a button that takes you to where that
 * part is set, on this page.
 */
export function Recipe({
  automation: a,
  presets,
  channelName,
  onJump,
  inPlace,
  opened = null,
  editable,
}: {
  automation: Automation;
  presets: AgentPreset[];
  channelName: (id: string) => string;
  /** Absent: a sentence to read only (a card in the list), its words not buttons. */
  onJump?: (target: RecipeTarget, anchor: HTMLElement, word: RecipeWord) => void;
  /** Words whose editor opens under them rather than in a section further down. */
  inPlace?: (target: RecipeTarget) => boolean;
  /** The word whose editor is open now. */
  opened?: RecipeTarget | null;
  /** Absent: every word is a button. Otherwise only the words it allows; the rest read only. */
  editable?: (word: RecipeWord) => boolean;
}) {
  const word = (text: string, target: RecipeTarget, label: string, which: RecipeWord) =>
    onJump && (editable?.(which) ?? true) ? (
      <button
        type="button"
        className="au-recipe-word"
        aria-label={label}
        aria-haspopup={inPlace?.(target) ? "dialog" : undefined}
        aria-expanded={inPlace?.(target) ? opened === target : undefined}
        data-target={target}
        data-word={which}
        onClick={(e) => onJump(target, e.currentTarget, which)}
      >
        {text}
      </button>
    ) : (
      <b className="au-recipe-word" data-plain="true">
        {text}
      </b>
    );
  const presetId = a.prompt?.presetId ?? a.config?.presetId ?? "";
  const agent = presets.find((p) => p.id === parseAgentRef(presetId).presetId)?.name ?? (presetId ? "a missing agent" : "no agent");
  const hashes = (ids: string[]) => ids.map((id) => `#${channelName(id).replace(/^#/, "")}`).join(", ");

  const lotusBot = lotusBotSentence(a);
  if (lotusBot) return <p className="au-recipe">{lotusBot}</p>;

  if (a.actionKind === "agent_prompt") {
    const p = a.prompt;
    const when = a.schedule ? describeCron(a.schedule.cron) : "When you press Run now";
    const places = ["Today", p?.dmSelf ? "your Slack DM" : null, p?.toLotusBot ? "LotusBot's chat" : null].filter((x): x is string => !!x);
    const where = places.length > 1 ? `${places.slice(0, -1).join(", ")} and ${places.at(-1)}` : places[0];
    return (
      <p className="au-recipe" aria-label={onJump ? "What it does" : undefined}>
        {word(when, "settings", "Change when it runs", "when")}, run {word(agent, "agent", "Change the agent", "agent")} with the prompt below, and put the result in{" "}
        {word(where, "delivery", "Change where results go", "where")}
        {p?.slackChannel ? <>, then post to {word(hashes([p.slackChannel]), "settings", "Change the channel it posts to", "channel")} after you press Send</> : null}.
      </p>
    );
  }

  const slackIn = a.triggerKind === "slack" && a.slack?.channels.length ? a.slack : null;
  const starts = [
    slackIn ? `someone asks ${slackIn.team ? "you or your team" : "you"} in ${hashes(slackIn.channels)}` : null,
    a.github ? "GitHub asks you to review" : null,
  ].filter(Boolean) as string[];
  const account = a.config?.account;
  return (
    <p className="au-recipe" aria-label={onJump ? "What it does" : undefined}>
      When {word(starts.length ? starts.join(" or ") : "you paste a pull request link", "trigger", "Change what starts it", "starts")}, review it with{" "}
      {word(agent, "agent", "Change the agent", "agent")}
      {account ? <>, comment on GitHub as {word(account, "settings", "Change the GitHub account", "account")}</> : null}, and wait in Today until you press Send.
    </p>
  );
}
