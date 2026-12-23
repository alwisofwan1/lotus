import { clock } from "./shape";
import type { StoryWords } from "./words";

const MINUTE = 60_000;
export const SNOOZE_MS = 10 * MINUTE;

export interface RemindTime {
  at: number;
  /** Why this time, in a few words. */
  note: string;
}

const atHour = (day: number, hour: number, minute = 0): number => new Date(day).setHours(hour, minute, 0, 0);

/** The start of the next working day. */
function nextMorning(now: number): number {
  const day = new Date(now);
  do day.setDate(day.getDate() + 1);
  while (day.getDay() === 0 || day.getDay() === 6);
  return atHour(day.getTime(), 9);
}

/**
 * Times worth offering at `now`, the soonest first. `again`: the user was just reminded, so they
 * need a little more time, not another part of the day.
 */
export function remindTimes({ now, dueMs, person, again, words }: { now: number; dueMs: number | null; person: string; again: boolean; words: StoryWords }): RemindTime[] {
  const times: RemindTime[] = [];
  const soonest = now + SNOOZE_MS;
  if (again) times.push({ at: soonest, note: words.tenMinutes });
  if (dueMs !== null) {
    // Early enough to still do it: half an hour, or ten minutes when it is that close.
    const before = [again ? 10 : 30, 10].map((minutes) => dueMs - minutes * MINUTE).find((at) => (again ? at > soonest : at >= soonest));
    if (before) times.push({ at: before, note: words.beforeDue(person) });
  }
  if (again && dueMs !== null && dueMs > now) return times;
  // On a round five minutes, as a person would say it.
  times.push({ at: Math.ceil((now + 60 * MINUTE) / (5 * MINUTE)) * 5 * MINUTE, note: words.oneHour });
  if (dueMs === null || dueMs <= now) {
    const afternoon = atHour(now, 16, 30);
    if (!again && afternoon - now > 90 * MINUTE) times.push({ at: afternoon, note: words.thisAfternoon });
    times.push({ at: nextMorning(now), note: words.startOfWork });
  }
  return times.sort((a, b) => a.at - b.at);
}

/** "jam 14:30", "besok 09:00", "Senin 09:00", or the full date. */
export function sayTime(ms: number, words: StoryWords, now: number): string {
  const time = clock(ms, words.locale, ms);
  const days = Math.round((atHour(ms, 0) - atHour(now, 0)) / (24 * 60 * MINUTE));
  if (days === 0) return words.today(time);
  if (days === 1) return words.tomorrow(time);
  if (days > 1 && days < 7) return `${new Date(ms).toLocaleDateString(words.locale, { weekday: "long" })} ${time}`;
  return clock(ms, words.locale, now);
}

/** The same for a button: today needs no word before the time. */
export function timeTitle(ms: number, words: StoryWords, now: number): string {
  const said = new Date(ms).toDateString() === new Date(now).toDateString() ? clock(ms, words.locale, now) : sayTime(ms, words, now);
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/** `ms` as a `datetime-local` field holds it. */
export function fieldTime(ms: number): string {
  const d = new Date(ms);
  return new Date(ms - d.getTimezoneOffset() * MINUTE).toISOString().slice(0, 16);
}
