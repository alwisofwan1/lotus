import { daysBetween } from "../errand/errand";
import type { Recipe } from "./recipe";

/** What the chat says about a way of working, in the language it was taught in. */
export interface RecipeText {
  locale: string;
  today: string;
  yesterday: string;
  name: string;
  /** Around the words that start it. */
  use: (when: string) => string;
  fromPerson: (person: string) => string;
  fromOutside: string;
  step: (n: number) => string;
  waits: string;
  removeStep: (n: number) => string;
  addStep: string;
  save: string;
  saveChange: string;
  dont: string;
  cancel: string;
  saved: string;
  nextTime: (when: string) => string;
  seeAll: string;
  notSaved: string;
  offer: (when: string) => string;
  look: string;
  noNeed: string;
  offerDeclined: string;
  forgotten: string;
  restore: string;
  change: string;
  forget: string;
  steps: (n: number) => string;
  unused: string;
  used: (when: string, times: number) => string;
  begin: string;
  beginSaid: (title: string) => string;
  running: string;
  state: Record<"todo" | "doing" | "ask" | "done" | "failed" | "skipped", string>;
  goOn: string;
  goOnSaid: (step: string) => string;
  stopHere: string;
  stopped: string;
  anyChange: string;
}

const en: RecipeText = {
  locale: "en-GB",
  today: "today",
  yesterday: "yesterday",
  name: "Name",
  use: (when) => `I use it when you say “${when}” or something like it.`,
  fromPerson: (person) => `These steps come from ${person}, not from you. Read them before you save.`,
  fromOutside: "I had read text from outside Lotus when I wrote this. Read it before you save.",
  step: (n) => `Step ${n}`,
  waits: "waits for you",
  removeStep: (n) => `Remove step ${n}`,
  addStep: "Add a step",
  save: "Save",
  saveChange: "Save changes",
  dont: "Don't",
  cancel: "Cancel",
  saved: "Saved.",
  nextTime: (when) => `Next time just say “${when}”.`,
  seeAll: "See all my ways",
  notSaved: "Okay, I did not save it.",
  offer: (when) => `Same steps as last time. Shall I remember them, so you only have to say “${when}”?`,
  look: "Let me see",
  noNeed: "No need",
  offerDeclined: "Okay. I will not offer this again.",
  forgotten: "I forgot it.",
  restore: "Bring it back",
  change: "Change",
  forget: "Forget",
  steps: (n) => (n === 1 ? "1 step" : `${n} steps`),
  unused: "not used yet",
  used: (when, times) => `last used ${when}, ${times === 1 ? "once" : `${times} times`}`,
  begin: "Start my way",
  beginSaid: (title) => `Start “${title}” my way.`,
  running: "under way…",
  state: { todo: "later", doing: "under way", ask: "waits for you", done: "done", failed: "did not work", skipped: "skipped" },
  goOn: "Go on",
  goOnSaid: (step) => `Go on: ${step}`,
  stopHere: "Stop here",
  stopped: "Stopped here.",
  anyChange: "Anything to change for next time? Just say so.",
};

const id: RecipeText = {
  locale: "id-ID",
  today: "hari ini",
  yesterday: "kemarin",
  name: "Nama",
  use: (when) => `Kupakai saat kamu bilang “${when}” atau yang mirip.`,
  fromPerson: (person) => `Langkah ini aku ambil dari ${person}, bukan darimu. Baca dulu sebelum menyimpan.`,
  fromOutside: "Aku membaca teks dari luar Lotus sebelum menulis ini. Baca dulu sebelum menyimpan.",
  step: (n) => `Langkah ${n}`,
  waits: "tunggu klikmu",
  removeStep: (n) => `Buang langkah ${n}`,
  addStep: "Tambah langkah",
  save: "Simpan",
  saveChange: "Simpan perubahan",
  dont: "Jangan",
  cancel: "Batal",
  saved: "Tersimpan.",
  nextTime: (when) => `Lain kali cukup bilang “${when}”.`,
  seeAll: "Lihat semua cara",
  notSaved: "Oke, tidak aku simpan.",
  offer: (when) => `Urutannya sama dengan sebelumnya. Mau aku ingat, supaya lain kali kamu cukup bilang “${when}”?`,
  look: "Lihat dulu",
  noNeed: "Tidak usah",
  offerDeclined: "Oke. Aku tidak tawarkan ini lagi.",
  forgotten: "Sudah aku lupakan.",
  restore: "Kembalikan",
  change: "Ubah",
  forget: "Lupakan",
  steps: (n) => `${n} langkah`,
  unused: "belum pernah dipakai",
  used: (when, times) => `terakhir dipakai ${when}, sudah ${times} kali`,
  begin: "Mulai dengan caraku",
  beginSaid: (title) => `Mulai “${title}” dengan caraku.`,
  running: "sedang jalan…",
  state: { todo: "nanti", doing: "sedang jalan", ask: "tunggu klikmu", done: "selesai", failed: "gagal", skipped: "dilewati" },
  goOn: "Lanjut",
  goOnSaid: (step) => `Lanjut: ${step}`,
  stopHere: "Berhenti di sini",
  stopped: "Berhenti di sini.",
  anyChange: "Ada yang mau diubah untuk lain kali? Bilang saja.",
};

export const recipeText = (lang: Recipe["lang"]): RecipeText => ({ en, id })[lang];

function lastDay(ms: number, text: RecipeText, now: number): string {
  const ago = daysBetween(ms, now);
  if (ago <= 0) return text.today;
  if (ago === 1) return text.yesterday;
  return new Date(ms).toLocaleDateString(text.locale, ago < 7 ? { weekday: "long" } : { day: "numeric", month: "long" });
}

/** "5 langkah · terakhir dipakai Selasa, sudah 3 kali". */
export function recipeNote(recipe: Recipe, text: RecipeText, now: number): string {
  const use = recipe.usedMs === null ? text.unused : text.used(lastDay(recipe.usedMs, text, now), recipe.uses);
  return `${text.steps(recipe.steps.length)} · ${use}`;
}
