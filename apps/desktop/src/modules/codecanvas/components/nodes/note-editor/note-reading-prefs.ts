"use client";
import { useSyncExternalStore } from "react";
import type { CSSProperties } from "react";

/**
 * How note text reads (the header's Aa panel, mockups/note-glass.html). One setting for every
 * note on this machine: set it once, and each open note follows at once.
 */
export type NoteFace = "sans" | "serif" | "mono";
export type NoteLineHeight = "compact" | "normal" | "relaxed";
export type NotePageWidth = "narrow" | "normal" | "wide";

export interface NoteReadingPrefs {
  face: NoteFace;
  /** Body text size in px; null follows the canvas Node text size. */
  size: number | null;
  lineHeight: NoteLineHeight;
  width: NotePageWidth;
}

export const NOTE_READING_DEFAULTS: NoteReadingPrefs = { face: "sans", size: null, lineHeight: "normal", width: "normal" };
export const NOTE_SIZE_RANGE = { min: 13, max: 20, step: 0.5, fallback: 15.5 } as const;

export const NOTE_FACES: { value: NoteFace; label: string; family: string }[] = [
  { value: "sans", label: "Sans", family: "var(--nv-font-body)" },
  { value: "serif", label: "Serif", family: "\"Source Serif 4 Variable\", \"Source Serif 4\", Georgia, serif" },
  { value: "mono", label: "Mono", family: "ui-monospace, SFMono-Regular, Menlo, monospace" },
];
export const NOTE_LINE_HEIGHTS: { value: NoteLineHeight; label: string; ratio: number }[] = [
  { value: "compact", label: "Compact", ratio: 1.5 },
  { value: "normal", label: "Normal", ratio: 1.78 },
  { value: "relaxed", label: "Relaxed", ratio: 2.05 },
];
export const NOTE_PAGE_WIDTHS: { value: NotePageWidth; label: string; measure: string }[] = [
  { value: "narrow", label: "Narrow", measure: "min(560px, 58ch)" },
  { value: "normal", label: "Normal", measure: "min(660px, 70ch)" },
  { value: "wide", label: "Wide", measure: "min(820px, 86ch)" },
];

const STORAGE_KEY = "lotus.canvas.note-reading";
const listeners = new Set<() => void>();
let current: NoteReadingPrefs | null = null;

function pick<T extends string>(value: unknown, allowed: { value: T }[], fallback: T): T {
  return allowed.some((option) => option.value === value) ? (value as T) : fallback;
}

/** Reads storage defensively: an old or hand-edited value falls back field by field. */
function load(): NoteReadingPrefs {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<NoteReadingPrefs>) : {};
    const size = typeof parsed.size === "number" && parsed.size >= NOTE_SIZE_RANGE.min && parsed.size <= NOTE_SIZE_RANGE.max ? parsed.size : null;
    return {
      face: pick(parsed.face, NOTE_FACES, NOTE_READING_DEFAULTS.face),
      size,
      lineHeight: pick(parsed.lineHeight, NOTE_LINE_HEIGHTS, NOTE_READING_DEFAULTS.lineHeight),
      width: pick(parsed.width, NOTE_PAGE_WIDTHS, NOTE_READING_DEFAULTS.width),
    };
  } catch {
    return NOTE_READING_DEFAULTS;
  }
}

export function getNoteReadingPrefs(): NoteReadingPrefs {
  current ??= load();
  return current;
}

export function setNoteReadingPrefs(patch: Partial<NoteReadingPrefs> | null): void {
  current = patch === null ? NOTE_READING_DEFAULTS : { ...getNoteReadingPrefs(), ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* storage full or blocked: the setting still applies for this session */
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNoteReadingPrefs(): NoteReadingPrefs {
  return useSyncExternalStore(subscribe, getNoteReadingPrefs, () => NOTE_READING_DEFAULTS);
}

/** The CSS variables note-glass.css reads. A default value sets nothing, so the stylesheet decides. */
export function noteReadingStyle(prefs: NoteReadingPrefs): CSSProperties {
  const style: Record<string, string> = {};
  if (prefs.face !== "sans") style["--note-face"] = NOTE_FACES.find((f) => f.value === prefs.face)!.family;
  if (prefs.size !== null) style["--note-fs"] = `${prefs.size}px`;
  if (prefs.lineHeight !== "normal") style["--note-lh"] = String(NOTE_LINE_HEIGHTS.find((l) => l.value === prefs.lineHeight)!.ratio);
  if (prefs.width !== "normal") style["--note-measure"] = NOTE_PAGE_WIDTHS.find((w) => w.value === prefs.width)!.measure;
  return style as CSSProperties;
}

/** Test seam: forget the cached value so the next read comes from storage again. */
export function resetNoteReadingPrefsForTest(): void {
  current = null;
  listeners.clear();
}
