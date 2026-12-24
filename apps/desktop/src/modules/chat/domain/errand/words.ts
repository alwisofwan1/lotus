import { clock } from "../story/shape";
import { daysBetween, type Errand, type ErrandDay, type ErrandWait, type Nudge } from "./errand";

type Lang = Errand["lang"];

/** What the chat says about an errand, in the language it was made in. */
export interface ErrandWords {
  locale: string;
  today: string;
  tomorrow: string;
  and: string;
  strip: string;
  /** Around the reminder times: "I will remind you **Monday 16:30**." */
  remind: string;
  remindMoved: string;
  change: string;
  cancel: string;
  finish: string;
  noReminder: string;
  again: string;
  dayBefore: string;
  thatMorning: string;
  halfHour: string;
  atTime: string;
  told: (when: string) => string;
  ready: string;
  doneIt: string;
  tell: (person: string) => string;
  move: string;
  readySaid: string;
  onceMore: (when: string) => string;
  doneSaid: string;
  noMore: string;
  anyTime: string;
  at: (time: string) => string;
  pickOwn: string;
  set: string;
  movedTo: string;
  notTold: (person: string) => string;
  moveTo: (when: string) => string;
  stay: (when: string) => string;
  stayed: (when: string) => string;
  watching: string;
  once: Record<ErrandWait["happening"], string>;
  untilThen: (date: string) => string;
  stopped: string;
  toldEvent: string;
  openItem: string;
  event: Record<ErrandWait["happening"], (title: string) => string>;
  waitingFor: string;
  askedBy: (person: string) => string;
  reminds: (when: string) => string;
  noTimes: string;
  endsBy: (date: string) => string;
  stop: string;
  ended: Record<"done" | "cancelled", string>;
  oneHour: string;
}

const en: ErrandWords = {
  locale: "en-GB",
  today: "Today",
  tomorrow: "tomorrow",
  and: " and ",
  strip: "The days until then",
  remind: "I will remind you",
  remindMoved: "OK. Now I will remind you",
  change: "Change",
  cancel: "Cancel",
  finish: "Done",
  noReminder: "OK, no reminder.",
  again: "Set it again",
  dayBefore: "The day before",
  thatMorning: "That morning",
  halfHour: "30 minutes before",
  atTime: "At the time",
  told: (when) => `I reminded you ${when}.`,
  ready: "I am ready",
  doneIt: "It is done",
  tell: (person) => `Tell ${person}`,
  move: "Move the day",
  readySaid: "Great.",
  onceMore: (when) => `I will remind you once more ${when}.`,
  doneSaid: "Done.",
  noMore: "I will not remind you again.",
  anyTime: "any time",
  at: (time) => `at ${time}`,
  pickOwn: "or pick your own",
  set: "Set",
  movedTo: "OK, my reminder moved to",
  notTold: (person) => `${person} does not know yet. Tell them?`,
  moveTo: (when) => `Move it to ${when}`,
  stay: (when) => `Keep ${when}`,
  stayed: (when) => `OK, it stays on ${when}.`,
  watching: "I am watching",
  once: {
    merged: "I tell you once when it is merged. Then I stop.",
    checks: "I tell you once when its checks finish. Then I stop.",
    reply: "I tell you once when somebody replies. Then I stop.",
  },
  untilThen: (date) => `If nothing happens by ${date}, I tell you that too.`,
  stopped: "OK, I stopped watching it.",
  toldEvent: "I told you about this one.",
  openItem: "Open on GitHub",
  event: { merged: (t) => `${t} is merged`, checks: (t) => `The checks of ${t} finish`, reply: (t) => `Somebody replies on ${t}` },
  waitingFor: "Waiting for something to happen",
  askedBy: (person) => `Asked by ${person}`,
  reminds: (when) => `reminds you ${when}`,
  noTimes: "no reminder left",
  endsBy: (date) => `stops by itself on ${date}`,
  stop: "Stop",
  ended: { done: "OK, done", cancelled: "OK, stopped" },
  oneHour: "In 1 hour",
};

const id: ErrandWords = {
  locale: "id-ID",
  today: "Hari ini",
  tomorrow: "besok",
  and: " dan ",
  strip: "Hari-hari sampai harinya",
  remind: "Aku ingatkan",
  remindMoved: "Oke. Sekarang aku ingatkan",
  change: "Ubah",
  cancel: "Batalkan",
  finish: "Selesai",
  noReminder: "Oke, aku tidak ingatkan.",
  again: "Pasang lagi",
  dayBefore: "Sehari sebelumnya",
  thatMorning: "Pagi harinya",
  halfHour: "30 menit sebelumnya",
  atTime: "Tepat waktunya",
  told: (when) => `Sudah aku ingatkan ${when}.`,
  ready: "Sudah siap",
  doneIt: "Sudah selesai",
  tell: (person) => `Kabari ${person}`,
  move: "Geser hari",
  readySaid: "Mantap.",
  onceMore: (when) => `${capital(when)} aku ingatkan sekali lagi.`,
  doneSaid: "Beres.",
  noMore: "Aku tidak ingatkan lagi.",
  anyTime: "bebas",
  at: (time) => `jam ${time}`,
  pickOwn: "atau pilih sendiri",
  set: "Pasang",
  movedTo: "Oke, pengingatku pindah ke",
  notTold: (person) => `${person} belum tahu. Mau kabari?`,
  moveTo: (when) => `Pindahkan ke ${when}`,
  stay: (when) => `Tetap ${when}`,
  stayed: (when) => `Oke, tetap ${when}.`,
  watching: "Aku jaga",
  once: {
    merged: "Begitu di-merge, aku kabari kamu sekali. Lalu aku berhenti.",
    checks: "Begitu ceknya selesai, aku kabari kamu sekali. Lalu aku berhenti.",
    reply: "Begitu ada yang membalas, aku kabari kamu sekali. Lalu aku berhenti.",
  },
  untilThen: (date) => `Kalau sampai ${date} belum terjadi, aku bilang juga.`,
  stopped: "Oke, aku berhenti menjaganya.",
  toldEvent: "Yang ini sudah aku kabari.",
  openItem: "Buka di GitHub",
  event: { merged: (t) => `${t} di-merge`, checks: (t) => `Cek ${t} selesai`, reply: (t) => `Ada balasan di ${t}` },
  waitingFor: "Menunggu kejadian",
  askedBy: (person) => `Diminta ${person}`,
  reminds: (when) => `ingatkan ${when}`,
  noTimes: "tidak ada pengingat lagi",
  endsBy: (date) => `berhenti sendiri ${date}`,
  stop: "Berhenti",
  ended: { done: "Oke, selesai", cancelled: "Oke, berhenti" },
  oneHour: "1 jam lagi",
};

const WORDS: Record<Lang, ErrandWords> = { en, id };
export const errandWords = (lang: Lang): ErrandWords => WORDS[lang];

export const timeOf = (ms: number): string => clock(ms, "en-GB", ms);
export const dateOf = (ms: number, words: ErrandWords): string => new Date(ms).toLocaleDateString(words.locale, { day: "numeric", month: "long" });

/** "Tuesday"; "today"; or with its date when the weekday alone could mean another week. */
export function dayName(ms: number, words: ErrandWords, now: number): string {
  const ahead = daysBetween(now, ms);
  if (ahead === 0) return words.today.toLowerCase();
  const near = Math.abs(ahead) < 7;
  return new Date(ms).toLocaleDateString(words.locale, near ? { weekday: "long" } : { weekday: "short", day: "numeric", month: "short" });
}

/** "Tuesday 14:00". */
export const dayTime = (ms: number, words: ErrandWords, now: number): string => `${dayName(ms, words, now)} ${timeOf(ms)}`;

/** "tomorrow at 09:00", in the middle of a sentence. */
export const soonTime = (ms: number, words: ErrandWords, now: number): string =>
  `${daysBetween(now, ms) === 1 ? words.tomorrow : dayName(ms, words, now)} ${words.at(timeOf(ms))}`;

/** "The day before, 16:30"; the weekday instead when a weekend lies between. */
export function nudgeName(nudge: Nudge, day: ErrandDay, words: ErrandWords, now: number): string {
  const name = {
    day_before: daysBetween(nudge.atMs, day.atMs) === 1 ? words.dayBefore : capital(dayName(nudge.atMs, words, now)),
    morning: words.thatMorning,
    half_hour: words.halfHour,
    at_time: words.atTime,
    again: words.again,
    happened: words.again,
  }[nudge.kind];
  return `${name}, ${timeOf(nudge.atMs)}`;
}

export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A title inside a sentence: "deploy Orbit", but "QA export" keeps its capitals. */
export function inside(title: string): string {
  const [first = "", second = ""] = title;
  return second === second.toLowerCase() && !/\d/.test(second) ? first.toLowerCase() + title.slice(1) : title;
}

type Draft = (person: string, title: string, day: string, time: string | null) => string;

/** Drafts to the person who asked, in the language they write in. The user reads and changes them first. */
const DRAFTS: Record<Lang, Record<"before" | "today" | "move", Draft>> = {
  en: {
    before: (person, title, day, time) => `Hi ${person}, on track for ${day}${time ? ` at ${time}` : ""}: ${title}.`,
    today: (person, title, _day, time) => `Hi ${person}, still on for today${time ? ` at ${time}` : ""}: ${title}.`,
    move: (person, title, day, time) => `Hi ${person}, can we move this to ${day}${time ? ` at ${time}` : ""}: ${title}?`,
  },
  id: {
    before: (person, title, day, time) => `Halo ${person}, persiapan ${title} untuk ${day}${time ? ` jam ${time}` : ""} sudah jalan.`,
    today: (person, title, _day, time) => `Halo ${person}, ${title} tetap ${time ? `jam ${time} ` : ""}hari ini ya.`,
    move: (person, title, day, time) => `Halo ${person}, ${title} bisa kita geser ke ${day}${time ? ` jam ${time}` : ""}?`,
  },
};

export function draftTo(errand: Errand, day: ErrandDay, what: keyof (typeof DRAFTS)["en"], now: number): string {
  const words = errandWords(errand.personLang);
  return DRAFTS[errand.personLang][what](errand.person.split(/\s+/)[0], inside(errand.title), dayName(day.atMs, words, now), day.allDay ? null : timeOf(day.atMs));
}
