/**
 * LotusBot's User Profile and Memory (#386, ADR-0070 §2–3, §14), as Settings › LotusBot shows them.
 * Rust (`chat_runtime/memory.rs`) reads and writes the files; this file only shapes them for the UI.
 */

/** The Memory index's name: LotusBot reads it with every message. */
export const MEMORY_INDEX = "MEMORY";
export const DEFAULT_MEMORY_CAP_KB = 8;
export const MEMORY_CAP_CHOICES = [4, 8, 16, 32] as const;
/** From this share of the cap, the strip turns amber and a notice explains what happens next. */
export const MEMORY_NEARLY_FULL = 0.9;

export interface MemoryNote {
  name: string;
  index: boolean;
  summary: string;
  text: string;
  bytes: number;
  modifiedMs: number;
}

export interface LotusBotMemory {
  notes: MemoryNote[];
  used: number;
  cap: number;
}

export interface LotusBotProfile {
  text: string;
  bytes: number;
  cap: number;
}

/** "0.4 KB": one decimal, the way the meters read. */
export function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function textBytes(text: string): number {
  return new TextEncoder().encode(text.trim()).length;
}

export function nearlyFull(used: number, cap: number): boolean {
  return cap > 0 && used >= cap * MEMORY_NEARLY_FULL;
}

const DAY = 86_400_000;

/** How long ago a note changed: "today", "2 days", "1 week", "3 months". */
export function noteAge(modifiedMs: number, now: number): string {
  const days = Math.floor(Math.max(0, now - modifiedMs) / DAY);
  if (days < 1) return "today";
  if (days < 7) return days === 1 ? "1 day" : `${days} days`;
  if (days < 30) return Math.floor(days / 7) === 1 ? "1 week" : `${Math.floor(days / 7)} weeks`;
  const months = Math.floor(days / 30);
  return months === 1 ? "1 month" : `${months} months`;
}

/** The note's name in the list: the index reads "Index", a note its file name. */
export function noteTitle(note: Pick<MemoryNote, "name" | "index">): string {
  return note.index ? "Index" : note.name;
}

/** The lines a starter button adds to About you. */
export const PROFILE_STARTERS = [
  { label: "Role", line: "Role: " },
  { label: "Working hours", line: "Working hours: " },
  { label: "Language", line: "Language: " },
  { label: "Answers", line: "Answers: " },
] as const;

/** The starters not used yet: one goes away once its line is in the text. */
export function unusedStarters(text: string) {
  return PROFILE_STARTERS.filter((s) => !text.split("\n").some((line) => line.trimStart().startsWith(s.line.trim())));
}

/** The text with a starter's line added at the end, on its own line. */
export function withStarter(text: string, line: string): string {
  const head = text.trimEnd();
  return head ? `${head}\n${line}` : line;
}

/**
 * The notes a LotusBot turn wrote, from the paths its file changes touched: files directly in
 * `<folder>/memory/`, without the index. Names, in order, each once.
 */
export function rememberedNotes(paths: readonly string[], folder: string): string[] {
  const dir = `${folder.replace(/\/+$/, "")}/memory/`;
  const names = paths.flatMap((raw) => {
    // Claude names files by absolute path; a relative one is read against LotusBot's folder.
    const path = raw.startsWith("/") ? raw : `${dir.slice(0, -"memory/".length)}${raw.replace(/^\.\//, "")}`;
    if (!path.startsWith(dir)) return [];
    const name = path.slice(dir.length).match(/^([A-Za-z0-9._-]+)\.md$/)?.[1];
    return name && name !== MEMORY_INDEX ? [name] : [];
  });
  return [...new Set(names)];
}
