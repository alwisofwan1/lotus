import {
  answeredLine,
  latestReviewRounds,
  reviewRoomKey,
  wasDelivered,
  type Automation,
  type AutomationDraft,
} from "@/modules/automation";

/**
 * What the Dock's Automation app lists, as plain data: which automations a scope holds, what is
 * finished (Done today, History), and the one status line. "Waiting" is not derived here — it comes
 * from the module's `waitingItems`, the one definition every count uses.
 */

export type AutomationTab = "today" | "all" | "history";
/** "all", or a project (workspace) id. */
export type AutomationScope = string;
export const ALL_SCOPE = "all";

/** The project an automation runs in, or null for one that runs in the background. */
export function projectOf(a: Automation): string | null {
  return (a.actionKind === "agent_prompt" ? a.prompt?.workspaceId : a.config?.workspaceId) ?? null;
}

/** The automations a scope shows. */
export function scoped(automations: readonly Automation[], scope: AutomationScope): Automation[] {
  return scope === ALL_SCOPE ? [...automations] : automations.filter((a) => projectOf(a) === scope);
}

/** Items whose automation is in the scope (an item of an unknown automation shows only under All). */
export function inScope<T extends { automationId: string }>(items: readonly T[], ids: ReadonlySet<string> | null): T[] {
  return ids ? items.filter((d) => ids.has(d.automationId)) : [...items];
}

export type DoneKind = "sent" | "answered" | "delivered";

/** One finished thing: a review that went out, an answered question, a delivered result. */
export interface DoneItem {
  key: string;
  kind: DoneKind;
  item: AutomationDraft;
  atMs: number;
  title: string;
  line: string;
}

/**
 * Everything finished, newest first. A PR is one row (its latest sent round), and a PR that waits
 * again is left out here because it sits under Needs you.
 */
export function doneItems(
  { sent, answered, results }: { sent: readonly AutomationDraft[]; answered: readonly AutomationDraft[]; results: readonly AutomationDraft[] },
  waiting: readonly AutomationDraft[],
): DoneItem[] {
  const waitingRooms = new Set(waiting.map(reviewRoomKey).filter(Boolean));
  const rooms = latestReviewRounds([...sent]).filter((d) => !waitingRooms.has(reviewRoomKey(d)));
  const items: DoneItem[] = [
    ...rooms.map((d): DoneItem => {
      const n = d.content?.comments.length ?? 0;
      return { key: `sent:${d.id}`, kind: "sent", item: d, atMs: d.sentAtMs ?? d.createdAtMs, title: d.subject, line: `Review sent · ${n} comment${n === 1 ? "" : "s"}` };
    }),
    ...answered.map(
      (d): DoneItem => ({
        key: `answered:${d.id}`,
        kind: "answered",
        item: d,
        atMs: d.ask?.answer?.answeredAtMs ?? d.createdAtMs,
        title: d.subject,
        line: d.ask?.answer ? answeredLine(d.ask.answer) : "Answered",
      }),
    ),
    ...results
      .filter(wasDelivered)
      .slice(0, 20)
      .map(
        (d): DoneItem => ({
          key: `delivered:${d.id}`,
          kind: "delivered",
          item: d,
          atMs: d.createdAtMs,
          title: d.subject,
          line: d.result?.dm === "sent" ? "Sent to your DM" : d.status === "sent" ? "Posted" : "Result",
        }),
      ),
  ];
  return items.sort((x, y) => y.atMs - x.atMs);
}

const startOfDay = (ms: number) => {
  const at = new Date(ms);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
};

/** "Today", "Yesterday", then "Mon, Dec 14". */
export function dayLabel(ms: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return new Date(ms).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

export const isToday = (ms: number, now = Date.now()) => startOfDay(ms) === startOfDay(now);

/** Finished items by day, newest day first; each day keeps its newest-first order. */
export function byDay(items: readonly DoneItem[], now = Date.now()): { day: string; items: DoneItem[] }[] {
  const days: { day: string; items: DoneItem[] }[] = [];
  for (const item of items) {
    const day = dayLabel(item.atMs, now);
    const last = days[days.length - 1];
    if (last?.day === day) last.items.push(item);
    else days.push({ day, items: [item] });
  }
  return days;
}

/** A free-text search over a finished item: its title, its line and its automation's name. */
export function matchesDone(item: DoneItem, query: string, automationName?: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.title, item.line, automationName ?? ""].some((text) => text.toLowerCase().includes(q));
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
const WHEN = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

/** The status line: "6 automations · next run 09:00" (a weekday before the time when not today). */
export function statusLine(automations: readonly Automation[], now = Date.now()): string {
  const count = `${automations.length} automation${automations.length === 1 ? "" : "s"}`;
  const next = automations
    .filter((a) => a.enabled && typeof a.nextRunMs === "number" && a.nextRunMs >= now)
    .reduce<number | null>((soonest, a) => (soonest === null || (a.nextRunMs as number) < soonest ? (a.nextRunMs as number) : soonest), null);
  if (next === null) return `${count} · no run scheduled`;
  return `${count} · next run ${isToday(next, now) ? CLOCK.format(new Date(next)) : WHEN.format(new Date(next))}`;
}
