import type { Story, StoryEmoji } from "./story";

/** The story's own small words, in the language the story is told in. */
export interface StoryWords {
  locale: string;
  from: (sources: string, time: string) => string;
  original: (person: string) => string;
  ask: string;
  casual: string;
  formal: string;
  replyTo: (person: string) => string;
  send: (person: string) => string;
  sending: string;
  sent: (person: string) => string;
  openIn: (source: string) => string;
  now: string;
  passed: string;
  due: (time: string, person: string) => string;
  project: string;
  addTask: string;
  taskTitle: string;
  noProject: string;
  savedTask: (number: number | null | undefined) => string;
  openTask: string;
  skip: string;
  skipped: string;
  tell: (person: string) => string;
  reacted: string;
  react: (person: string) => string;
  more: (count: number, source: string) => string;
  see: string;
  putAway: string;
}

const en: StoryWords = {
  locale: "en-GB",
  from: (sources, time) => `from ${sources}, ${time}`,
  original: (person) => `Show what ${person} wrote`,
  ask: "What do you want to say?",
  casual: "Casual",
  formal: "Formal",
  replyTo: (person) => `Reply to ${person}`,
  send: (person) => `Send to ${person}`,
  sending: "Sending…",
  sent: (person) => `Sent to ${person}.`,
  openIn: (source) => `Open in ${source}`,
  now: "now",
  passed: "time is up",
  due: (time, person) => `${time}, due for ${person}`,
  project: "Project",
  addTask: "Add to Tasks",
  taskTitle: "Task title",
  noProject: "Open a project in Lotus first, then I can save this.",
  savedTask: (number) => (number ? `Saved as Task #${number}.` : "Saved in Tasks."),
  openTask: "Open the task",
  skip: "Not needed",
  skipped: "OK, I let this one go.",
  tell: (person) => `Tell ${person}?`,
  reacted: "sent",
  react: (person) => `Send ${person} an emoji`,
  more: (count, source) => `${count} older ${count === 1 ? "message waits" : "messages wait"} in ${source}.`,
  see: "See it",
  putAway: "Put away",
};

const id: StoryWords = {
  locale: "id-ID",
  from: (sources, time) => `dari ${sources}, ${time}`,
  original: (person) => `Lihat pesan asli ${person}`,
  ask: "Mau jawab apa?",
  casual: "Santai",
  formal: "Formal",
  replyTo: (person) => `Balasan untuk ${person}`,
  send: (person) => `Kirim ke ${person}`,
  sending: "Mengirim…",
  sent: (person) => `Terkirim ke ${person}.`,
  openIn: (source) => `Buka di ${source}`,
  now: "sekarang",
  passed: "waktunya lewat",
  due: (time, person) => `${time}, batas dari ${person}`,
  project: "Project",
  addTask: "Simpan ke Tasks",
  taskTitle: "Judul tugas",
  noProject: "Buka satu project di Lotus dulu, nanti aku simpan.",
  savedTask: (number) => (number ? `Tersimpan sebagai Task #${number}.` : "Tersimpan di Tasks."),
  openTask: "Buka tugasnya",
  skip: "Tidak perlu",
  skipped: "Oke, aku lupakan yang ini.",
  tell: (person) => `Kabari ${person}?`,
  reacted: "terkirim",
  react: (person) => `Kirim emoji ke ${person}`,
  more: (count, source) => `${count} pesan lama lagi menunggu di ${source}.`,
  see: "Lihat",
  putAway: "Tutup",
};

const WORDS: Record<Story["lang"], StoryWords> = { en, id };

export const wordsFor = (lang: Story["lang"]): StoryWords => WORDS[lang];

export const EMOJI: Record<StoryEmoji, string> = { thanks: "🙏", thumbs_up: "👍", party: "🎉", heart: "❤️", eyes: "👀", done: "✅" };

/** A place's own name; one this build does not know keeps its id, capitalised. */
export function sourceName(source: string): string {
  return { slack: "Slack", github: "GitHub" }[source] ?? source.charAt(0).toUpperCase() + source.slice(1);
}
