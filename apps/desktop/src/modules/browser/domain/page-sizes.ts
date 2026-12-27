// All sizes: one page at the width of a phone, a tablet and a desktop, side by side. What does not
// fit, in words; and one scroll place for all three, so the same part of the page stands side by
// side. Pure. The page part is scripts/browser/page-fits.js.

import { VIEWPORT_PRESETS, type DeviceMode } from "@/lib/browser-viewport";
import type { StepRun } from "./agent-steps";
import { isRaw, number, pagePath, unpackProof, words, type Box } from "./page-proof";

/** Left to right. */
export const SIZES: readonly DeviceMode[] = ["mobile", "tablet", "desktop"];

/** Something that does not fit at one size. */
export interface Misfit {
  /** Past the edge of the screen, or its own text cut off. */
  kind: "wide" | "cut";
  tag: string;
  name: string;
  selector: string;
  /** How far, in the page's pixels. */
  over: number;
  /** The first, and others with the same problem. */
  boxes: Box[];
}
/** A form of a phone on a large screen: its fields, or its buttons. A guess, so "All sizes" does not list it. */
export interface Stretched {
  tag: string;
  selector: string;
  width: number;
  boxes: Box[];
}
export interface SizedPage {
  url: string;
  width: number;
  height: number;
  paper: string;
  misfits: Misfit[];
  stretched?: Stretched[];
  /** Parts of the page, and where each starts. */
  places: [string, number][];
}

const readBox = (raw: unknown): Box | null => {
  if (!Array.isArray(raw)) return null;
  const [x, y, width, height] = raw.map(number);
  return width > 0 && height > 0 ? { x, y, width, height } : null;
};

const readBoxes = (raw: unknown): Box[] => (Array.isArray(raw) ? raw : []).slice(0, 20).flatMap((box) => readBox(box) ?? []);

/** The page says it, so every field is checked. */
export function readSizedPage(bytes: ArrayBuffer): { page: SizedPage; pictures: Blob[] } | null {
  try {
    const { raw, pictures } = unpackProof(bytes);
    if (!isRaw(raw) || typeof raw.url !== "string" || !Array.isArray(raw.faults) || !Array.isArray(raw.places)) return null;
    const misfits = raw.faults.slice(0, 20).flatMap((it): Misfit[] => {
      if (!isRaw(it) || (it.kind !== "wide" && it.kind !== "cut")) return [];
      const boxes = readBoxes(it.boxes);
      return boxes.length === 0 ? [] : [{ kind: it.kind, tag: words(it.tag, 40), name: words(it.name, 80), selector: words(it.selector, 300), over: Math.round(number(it.over)), boxes }];
    });
    const stretched = (Array.isArray(raw.stretched) ? raw.stretched : []).slice(0, 4).flatMap((it): Stretched[] => {
      const boxes = isRaw(it) ? readBoxes(it.boxes) : [];
      return isRaw(it) && boxes.length > 0 ? [{ tag: words(it.tag, 40), selector: words(it.selector, 420), width: Math.round(number(it.width)), boxes }] : [];
    });
    const places = raw.places.slice(0, 200).flatMap((it): [string, number][] => (Array.isArray(it) && typeof it[0] === "string" ? [[it[0], number(it[1])]] : []));
    return { page: { url: raw.url, width: Math.max(1, number(raw.width)), height: Math.max(1, number(raw.height)), paper: words(raw.paper, 80), misfits, stretched, places }, pictures };
  } catch {
    return null;
  }
}

/** A scroll bar takes a little of the width; more than that is a page that did not take the size. */
export const tookSize = (page: SizedPage, mode: DeviceMode) => Math.abs(page.width - VIEWPORT_PRESETS[mode].width) <= 20;

// ── In words ───────────────────────────────────────────────────────────────
const NOUNS: Record<string, string> = {
  table: "table", img: "picture", svg: "picture", picture: "picture", video: "video", canvas: "drawing", iframe: "frame", button: "button", a: "link", pre: "code", code: "code",
  p: "text", span: "text", li: "list", ul: "list", ol: "list", h1: "heading", h2: "heading", h3: "heading", h4: "heading", input: "field", select: "field", textarea: "field", form: "form", nav: "menu", header: "header", footer: "footer",
};
const nounOf = (misfit: Misfit) => (Object.hasOwn(NOUNS, misfit.tag) ? NOUNS[misfit.tag] : "box");
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function misfitSays(misfit: Misfit): string {
  const noun = nounOf(misfit);
  if (misfit.kind === "wide") return `${upper(noun)} ${misfit.over} px too wide`;
  return noun === "text" || noun === "box" ? "Text cut off" : `${upper(noun)} text cut off`;
}

export interface SizeProblem {
  mode: DeviceMode;
  misfit: Misfit;
}
export const problemsOf = (pages: Partial<Record<DeviceMode, SizedPage>>): SizeProblem[] => SIZES.flatMap((mode) => (pages[mode]?.misfits ?? []).map((misfit) => ({ mode, misfit })));

/** What "Ask … to fix" puts in the message. */
export function fitAsk(problems: readonly SizeProblem[], url: string): string {
  const lines = problems.map(({ mode, misfit }) => {
    const { label, width } = VIEWPORT_PRESETS[mode];
    const many = misfit.boxes.length;
    // The page made these names: no line breaks or code marks out of them.
    const element = ((many === 1 && misfit.selector) || misfit.name).replace(/[\s`]+/g, " ").trim();
    const what = `the ${nounOf(misfit)} \`${element}\`${many > 1 ? ` (${many} places)` : ""}`;
    return `On ${label.toLowerCase()} (${width} px) ${misfit.kind === "wide" ? `${what} is ${misfit.over} px wider than the screen` : `the text of ${what} is cut off`}.`;
  });
  return [...lines, `Please fix ${problems.length === 1 ? "it" : "them"} on ${pagePath(url)}.`].join("\n");
}
export const fixWord = (count: number) => (count === 1 ? "it" : count === 2 ? "both" : "all");

// ── One place for all ──────────────────────────────────────────────────────
/** Parts closer than this are beside each other, not under each other. */
const APART = 40;

/** Where each shared part starts, per size: as many stops in every list, from the top to the end. */
export function stopsOf(pages: readonly SizedPage[]): number[][] {
  const maps = pages.map((page) => new Map(page.places));
  const stops = pages.map(() => [0]);
  for (const [path] of pages[0]?.places ?? []) {
    const tops = maps.map((map) => map.get(path));
    if (tops.every((top, i) => top !== undefined && top >= stops[i][stops[i].length - 1] + APART && top <= pages[i].height - APART)) tops.forEach((top, i) => stops[i].push(top!));
  }
  pages.forEach((page, i) => stops[i].push(page.height));
  return stops;
}
/** Place `t` is part of the way through section `floor(t)`. */
export function topAt(stops: readonly number[], t: number): number {
  const i = Math.max(0, Math.min(stops.length - 2, Math.floor(t)));
  return stops[i] + (stops[i + 1] - stops[i]) * (t - i);
}
export function placeAt(stops: readonly number[], top: number): number {
  let i = 0;
  while (i < stops.length - 2 && stops[i + 1] <= top) i++;
  return i + (top - stops[i]) / (stops[i + 1] - stops[i]);
}

// ── Columns ────────────────────────────────────────────────────────────────
export const COLUMN_GAP = 14;
const NARROWEST: Record<DeviceMode, number> = { mobile: 168, tablet: 226, desktop: 300 };
/** Widths by the square root: the phone stays readable, the desktop still looks wide. */
export function columnWidths(room: number): Record<DeviceMode, number> {
  const all = SIZES.reduce((sum, mode) => sum + Math.sqrt(VIEWPORT_PRESETS[mode].width), 0);
  const free = room - COLUMN_GAP * (SIZES.length - 1);
  const of = (mode: DeviceMode) => {
    const { width } = VIEWPORT_PRESETS[mode];
    return Math.min(width, Math.max(NARROWEST[mode], Math.floor((free * Math.sqrt(width)) / all)));
  };
  return { mobile: of("mobile"), tablet: of("tablet"), desktop: of("desktop") };
}

/** The row of the turn this was read in, or null when that turn is not here. */
export function rowOfTime(runs: ReadonlyMap<string, StepRun>, at: number): string | null {
  for (const [row, run] of runs) if (at >= run.from && (run.to === null || at < run.to)) return row;
  return null;
}
