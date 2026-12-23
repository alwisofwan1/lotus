import { tauriInvoke } from "@/lib/tauri/runtime";

/** Settings › LotusBot › Slack watch (ADR-0072): the one `lotusbot_watch` Automation. */
export interface WatchConfig {
  /** Place → its own settings; a place not named is not watched. */
  sources: { slack?: SlackWatch };
  slip: boolean;
}

export interface SlackWatch {
  mentions: boolean;
  dms: boolean;
}

export interface WatchForm {
  enabled: boolean;
  config: WatchConfig;
}

export interface LotusBotWatch extends WatchForm {
  id: string;
  checkedMs: number | null;
  problem: string | null;
  lastRun: { status: string; detail: string | null; atMs: number } | null;
}

export const DEFAULT_WATCH: WatchForm = { enabled: false, config: { sources: { slack: { mentions: true, dms: true } }, slip: true } };

/** `null` until the user first turns it on. */
export const getLotusBotWatch = () => tauriInvoke<LotusBotWatch | null>("lotusbot_watch");
export const saveLotusBotWatch = (form: WatchForm) => tauriInvoke<LotusBotWatch>("lotusbot_save_watch", { form });
export const checkLotusBotWatch = () => tauriInvoke<LotusBotWatch>("lotusbot_check_watch");

function ago(ms: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - ms) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 48 * 60 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
}

/** Why the last check did not work, and what to do about it. */
export function watchProblem(problem: string): string {
  if (problem.includes("missing_scope")) return "Slack does not let Lotus search yet. In Connectors › Slack, copy the app manifest again, then reinstall the app in Slack.";
  if (problem.includes("not connected")) return "Slack is not connected. Connect it in Connectors.";
  return `The last check did not work: ${problem}`;
}

/** "Checked 1 min ago. Last: 2 need you, 14:05". */
export function watchStatus(watch: LotusBotWatch | null, now: number): string {
  if (!watch?.enabled) return "Off";
  if (watch.problem) return watchProblem(watch.problem);
  const parts = [watch.checkedMs ? `Checked ${ago(watch.checkedMs, now)}.` : "First check within a minute."];
  if (watch.lastRun) {
    const at = new Date(watch.lastRun.atMs);
    const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const day = at.toDateString() === new Date(now).toDateString() ? "" : `${at.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })} `;
    // "2 need you; posted to LotusBot" → the part before the semicolon.
    parts.push(`Last: ${(watch.lastRun.detail ?? watch.lastRun.status).split(";")[0]}, ${day}${time}`);
  }
  return parts.join(" ");
}
