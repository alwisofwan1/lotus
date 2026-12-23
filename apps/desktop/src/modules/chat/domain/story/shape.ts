import type { ReplyChoice, Story, StorySignal } from "./story";

/** `text` cut at the first mention of the person, so their name can be a button; null when it names nobody. */
export function splitAtPerson(text: string, person: string): { before: string; name: string; after: string } | null {
  // "Rina Example" is often told as "Rina".
  for (const name of [person, person.split(/\s+/)[0]]) {
    if (!name) continue;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").exec(text);
    if (match) return { before: text.slice(0, match.index), name: match[0], after: text.slice(match.index + match[0].length) };
  }
  return null;
}

export interface RailState {
  /** How full the rail is and where its mark stands, 0–100. */
  percent: number;
  tone: "going" | "declined" | "passed";
}

/** The mark keeps this far from both ends, so its words stay on the rail. */
const EDGE = 8;

/** Where the picked answer stands between the message and its deadline. */
export function railState(fromMs: number, dueMs: number, choice: ReplyChoice | null, now: number): RailState {
  if (choice?.declines) return { percent: EDGE, tone: "declined" };
  const at = choice?.atMs ?? now;
  if (at >= dueMs && !choice?.atMs) return { percent: 100 - EDGE, tone: "passed" };
  const share = dueMs > fromMs ? ((at - fromMs) / (dueMs - fromMs)) * 100 : 100;
  return { percent: Math.min(100 - EDGE, Math.max(EDGE, Math.round(share))), tone: "going" };
}

/** "14:05"; with its day when that is not the day of `near`. */
export function clock(ms: number, locale: string, near: number): string {
  const d = new Date(ms);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  if (d.toDateString() === new Date(near).toDateString()) return time;
  return `${d.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" })} ${time}`;
}

/** One steady colour for a person: the same name is always the same hue. */
export function personHue(name: string): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 360;
  return hash;
}

/** The message the slip opens: the first one that needs the user. */
export function firstSignal(story: Story): StorySignal | null {
  const key = story.parts.find((p) => p.signal)?.signal;
  return story.signals.find((s) => s.key === key) ?? story.signals[0] ?? null;
}

/** Every place the story comes from, once, in order. */
export function sourcesOf(story: Story): string[] {
  return [...new Set(story.signals.map((s) => s.source))];
}
