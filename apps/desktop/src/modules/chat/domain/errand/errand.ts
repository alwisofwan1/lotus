import "@/lib/zod-jitless";
import { z } from "zod";

/**
 * Something LotusBot keeps for the user until a day, or until something happens (ADR-0072). Rust
 * owns the rules (crate lotus-automation › watch/errand.rs); the chat draws it and sends clicks.
 * Both sides test against `tests/fixtures/errand.json` in that crate.
 */
export const nudgeKindSchema = z.enum(["day_before", "morning", "half_hour", "at_time", "again", "happened"]);
export type NudgeKind = z.infer<typeof nudgeKindSchema>;

const nudgeSchema = z.object({ kind: nudgeKindSchema, atMs: z.number(), state: z.enum(["off", "waiting", "told"]) });
export type Nudge = z.infer<typeof nudgeSchema>;

const daySchema = z.object({ type: z.literal("day"), atMs: z.number(), allDay: z.boolean() });
const eventSchema = z.object({
  type: z.literal("event"),
  source: z.string(),
  happening: z.enum(["merged", "checks", "reply"]),
  target: z.string(),
  name: z.string(),
  link: z.string(),
  untilMs: z.number(),
});
export type ErrandDay = Omit<z.infer<typeof daySchema>, "type">;
export type ErrandWait = z.infer<typeof eventSchema>;

export const errandSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Who asked; empty: the user themselves. */
  person: z.string(),
  lang: z.enum(["en", "id"]).catch("en"),
  personLang: z.enum(["en", "id"]).catch("en"),
  occasion: z.discriminatedUnion("type", [daySchema, eventSchema]),
  nudges: z.array(nudgeSchema),
  state: z.enum(["open", "done", "cancelled"]),
  ready: z.boolean(),
  /** When the user last gave it another day. */
  movedMs: z.number().nullable(),
  keptFrom: z.array(z.number()),
  /** What happened, once it did; the words of it are in the story. */
  news: z.unknown(),
  link: z.string().nullable(),
});
export type Errand = z.infer<typeof errandSchema>;

export type ErrandAct =
  | { type: "nudge"; kind: NudgeKind; on: boolean }
  | { type: "move"; atMs: number; allDay: boolean }
  /** Leave it on its day, when somebody asked to move it to `atMs`. */
  | { type: "keep"; atMs: number }
  | { type: "ready" | "done" | "cancel" | "restore" }
  | { type: "snooze"; atMs: number };

const DAY_MS = 86_400_000;
const midnight = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0);
/** `days` later at the same time of day, over a clock change too. */
const later = (ms: number, days: number): number => {
  const d = new Date(ms);
  return d.setDate(d.getDate() + days);
};
const weekend = (ms: number): boolean => [0, 6].includes(new Date(ms).getDay());

/** Calendar days from `now` to `ms`. */
export const daysBetween = (now: number, ms: number): number => Math.round((midnight(ms) - midnight(now)) / DAY_MS);

export const dayOf = (errand: Errand): ErrandDay | null => (errand.occasion.type === "day" ? errand.occasion : null);
export const waitOf = (errand: Errand): ErrandWait | null => (errand.occasion.type === "event" ? errand.occasion : null);
export const waiting = (errand: Errand): Nudge[] => errand.nudges.filter((n) => n.state === "waiting");
/** Those the user can still turn on or off. */
export const choices = (errand: Errand, now: number): Nudge[] => errand.nudges.filter((n) => n.atMs > now && n.kind !== "again");

export interface StripDay {
  at: number;
  today: boolean;
  /** The day it is for. */
  big: boolean;
  weekend: boolean;
  /** When LotusBot speaks up that day, the first time only. */
  nudge: number | null;
}

/** Seven days with the errand's day among them; none once that day has passed. */
export function week(errand: Errand, now: number): StripDay[] {
  const day = dayOf(errand);
  const ahead = day ? daysBetween(now, day.atMs) : -1;
  if (!day || ahead < 0) return [];
  const start = later(midnight(now), Math.max(0, ahead - 5));
  const nudges = errand.state === "open" ? waiting(errand) : [];
  return Array.from({ length: 7 }, (_, i) => {
    const at = later(start, i);
    return {
      at,
      today: daysBetween(now, at) === 0,
      big: daysBetween(at, day.atMs) === 0,
      weekend: weekend(at),
      nudge: nudges.find((n) => daysBetween(at, n.atMs) === 0)?.atMs ?? null,
    };
  });
}

/** The next two working days after its day (or after today, when that has passed), at its time. */
export function laterDays(day: ErrandDay, now: number): number[] {
  const found: number[] = [];
  let at = later(day.atMs, Math.max(0, -daysBetween(now, day.atMs)));
  while (found.length < 2) {
    at = later(at, 1);
    if (!weekend(at)) found.push(at);
  }
  return found;
}

/** The errands a turn's tool calls touched: those it set or ended, or else the list it read. */
export interface TouchedErrands {
  ids: string[];
  list: boolean;
}

/**
 * Read from the tools' answers, which each provider names differently (a prefix before the name). Only the
 * ids: the cards show what each errand is now, not what it was then.
 */
export function touchedErrands(calls: readonly { name: string; output: string | null }[]): TouchedErrands | null {
  const ids = (tool: RegExp) => [
    ...new Set(
      calls
        .filter((c) => tool.test(c.name))
        // A list can hold outside text, so it comes wrapped; and a long one can be cut.
        .flatMap((c) => [...(c.output ?? "").matchAll(/"id":("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]) as string)),
    ),
  ];
  const changed = ids(/lotus_remind_(set|end)$/);
  if (changed.length) return { ids: changed, list: false };
  const listed = ids(/lotus_remind_list$/);
  return listed.length ? { ids: listed, list: true } : null;
}
