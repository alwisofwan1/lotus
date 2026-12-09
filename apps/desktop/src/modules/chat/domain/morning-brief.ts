import "@/lib/zod-jitless";
import { z } from "zod";

/**
 * The morning summary's brief (#388, mockups/lotusbot-morning-brief.html, direction B "Cover"):
 * the structured part of a `thread/posted` event, written by Rust (crate lotus-automation ›
 * morning_summary.rs). The list is Lotus's own; the model wrote only `lead` and `start.why`.
 */
export const briefItemSchema = z.object({
  key: z.string(),
  section: z.enum(["review", "waiting", "in_review"]),
  label: z.string(),
  title: z.string(),
  detail: z.string(),
  since_ms: z.number().nullable().optional(),
  /** `pane` (#400): `target` is the pane id and `workspace` its surface, `codespace` or `canvas`. */
  open: z.object({ kind: z.enum(["url", "thread", "task", "pane"]), target: z.string(), workspace: z.string().nullable().optional() }),
  new: z.boolean(),
  /** Seen before, still waiting after two days: brought up again. */
  again: z.boolean().default(false),
});

export const morningBriefSchema = z.object({
  version: z.literal(1),
  at: z.number(),
  lead: z.string(),
  start: z.object({ key: z.string(), why: z.string() }).nullable(),
  items: z.array(briefItemSchema),
  more: z.array(z.object({ section: z.enum(["review", "waiting", "in_review"]), count: z.number() })).default([]),
  newCount: z.number(),
  againCount: z.number().default(0),
  failed: z.array(z.string()).default([]),
});

export type MorningBrief = z.infer<typeof morningBriefSchema>;
export type BriefItem = z.infer<typeof briefItemSchema>;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

/** "Wednesday", in the user's local time. */
export function briefWeekday(at: number): string {
  return WEEKDAYS[new Date(at).getDay()];
}

/** The two side labels: "09 DEC 2026" and "08:00 AM". */
export function briefSides(at: number): { date: string; time: string } {
  const d = new Date(at);
  const hours = d.getHours();
  const time = `${String(hours % 12 || 12).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
  return { date: `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`, time };
}

/** The item to start with: the brief's pick, else the first new one, else the first. */
export function startItem(brief: MorningBrief): BriefItem | null {
  return brief.items.find((i) => i.key === brief.start?.key) ?? brief.items.find((i) => i.new) ?? brief.items[0] ?? null;
}

/**
 * The cover's colours for a day: four soft blots that change daily and repeat for the same date,
 * so a brief looks the same each time it is opened. Hues stay in warm earth, sky and leaf ranges.
 */
export function coverPalette(at: number): { blots: { hue: number; sat: number; light: number; x: number; y: number }[]; ground: string } {
  const d = new Date(at);
  let seed = d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
  const next = () => {
    // A small LCG: deterministic, enough for colours.
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const families = [
    [30, 48], // amber
    [200, 225], // sky
    [95, 125], // leaf
    [12, 28], // clay
  ];
  const blots = families.map(([lo, hi]) => ({
    hue: Math.round(lo + next() * (hi - lo)),
    sat: Math.round(38 + next() * 32),
    light: Math.round(58 + next() * 18),
    x: Math.round(10 + next() * 80),
    y: Math.round(15 + next() * 75),
  }));
  return { blots, ground: `hsl(${Math.round(36 + next() * 10)} 45% 86%)` };
}

/** Lower-case Roman numerals for the list after "Start here": ii, iii, iv… */
export function roman(n: number): string {
  const table: [number, string][] = [
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let out = "";
  for (const [value, mark] of table) {
    while (n >= value) {
      out += mark;
      n -= value;
    }
  }
  return out;
}
