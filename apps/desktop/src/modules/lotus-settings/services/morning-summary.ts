import { tauriInvoke } from "@/lib/tauri/runtime";

/** Settings › LotusBot › Morning summary (#388): the one `morning_summary` Automation. */
export interface MorningSummary {
  id: string;
  enabled: boolean;
  /** "mon".."sun", Monday first. */
  days: string[];
  /** HH:MM, the user's time zone. */
  time: string;
  prs: boolean;
  chats: boolean;
  tasks: boolean;
  nextRunMs: number | null;
  lastRun: { status: string; detail: string | null; atMs: number } | null;
}

export type MorningSummaryForm = Pick<MorningSummary, "enabled" | "days" | "time" | "prs" | "chats" | "tasks">;

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri"];
export const EVERY_DAY = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export const DEFAULT_MORNING: MorningSummaryForm = { enabled: false, days: WEEKDAYS, time: "08:00", prs: true, chats: true, tasks: true };
export const MORNING_TIMES = ["06:00", "06:30", "07:00", "07:30", "08:00", "08:30", "09:00", "09:30", "10:00"];

/** `null` until the user first turns it on. */
export function getMorningSummary(): Promise<MorningSummary | null> {
  return tauriInvoke<MorningSummary | null>("lotusbot_morning_summary");
}

export function saveMorningSummary(form: MorningSummaryForm): Promise<MorningSummary> {
  return tauriInvoke<MorningSummary>("lotusbot_save_morning_summary", { form });
}

export function runMorningSummaryNow(automationId: string): Promise<unknown> {
  return tauriInvoke("automation_run_scheduled_now", { automationId });
}

/** Asks the shell to open Automations on one automation; WorkspaceShellPage listens. */
export const OPEN_AUTOMATION_EVENT = "lotus:open-automation";

/** "Next: tomorrow 08:00 · Last: today 08:00, 3 new; posted to LotusBot". */
export function morningStatus(summary: MorningSummary | null, now: number): string {
  if (!summary?.enabled) return "Off";
  const when = (ms: number) => {
    const d = new Date(ms);
    const day = new Date(now);
    const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
    const tomorrow = new Date(now + 86_400_000);
    const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (sameDay(d, day)) return `today ${time}`;
    if (sameDay(d, tomorrow)) return `tomorrow ${time}`;
    return `${d.toLocaleDateString([], { weekday: "short" })} ${time}`;
  };
  const parts: string[] = [];
  if (summary.nextRunMs) parts.push(`Next: ${when(summary.nextRunMs)}`);
  if (summary.lastRun) {
    const what = summary.lastRun.status === "skipped" ? "nothing new" : summary.lastRun.status === "failed" ? `failed: ${summary.lastRun.detail ?? "unknown"}` : (summary.lastRun.detail ?? summary.lastRun.status);
    parts.push(`Last: ${when(summary.lastRun.atMs)}, ${what}`);
  }
  return parts.join(" · ") || "On";
}
