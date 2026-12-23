import type { Automation } from "./automation-api";
import { describeCron } from "./format";

/**
 * Automations LotusBot owns: made and set in Settings › LotusBot, with no agent, prompt or
 * delivery of their own. Everywhere else they are one sentence.
 */
const SENTENCES: Record<string, (a: Automation) => string> = {
  morning_summary: (a) =>
    `${a.schedule ? describeCron(a.schedule.cron) : "On demand"}, LotusBot looks at what waits for you and posts a brief into its chat. With nothing new, it posts nothing.`,
  lotusbot_watch: () => "Every minute, LotusBot looks for new messages to you. When one needs you, it tells you in its chat. With nothing new, it uses no model.",
};

/** What a LotusBot automation does, or null for any other. */
export function lotusBotSentence(a: Automation): string | null {
  return SENTENCES[a.actionKind]?.(a) ?? null;
}
