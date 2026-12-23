// Design Mode notes: what the page's cards say, checked, and how a note reads in the composer, in
// the message and in the transcript. Pure. The page part is scripts/browser/design-mode.js.

import type { Pick } from "./preview";

/** The looks a card can change; `css` and `unit` match `LOOKS` in design-describe.js. */
const LOOKS = {
  paddingX: { label: "Padding X", css: "padding-left, padding-right", unit: "px" },
  paddingY: { label: "Padding Y", css: "padding-top, padding-bottom", unit: "px" },
  gap: { label: "Gap", css: "gap", unit: "px" },
  radius: { label: "Radius", css: "border-radius", unit: "px" },
  size: { label: "Size", css: "font-size", unit: "px" },
  weight: { label: "Weight", css: "font-weight", unit: "" },
  ink: { label: "Text", css: "color", unit: "" },
  fill: { label: "Fill", css: "background-color", unit: "" },
} as const;
export type LookKey = keyof typeof LOOKS;
const LOOK_KEYS = Object.keys(LOOKS) as LookKey[];

export interface LookChange {
  /** A number, or `#rrggbb`; null = no colour. */
  from: number | string | null;
  to: number | string;
  /** The page's own colour it was picked from: `--brand`, and how to write it. */
  name?: string;
  css?: string;
}

/** One element of a note, as the page described it when it was clicked. */
export interface NoteElement {
  selector: string;
  tag: string;
  name: string;
  text: string;
  component: string;
  styles: Record<string, string>;
  html: string;
  box: { x: number; y: number; width: number; height: number } | null;
}

/** What makes a pick a note. The first element is the pick itself. */
export interface NoteDetails {
  /** The browser it is on, and whose composer it waits in (a chat, or an agent's pane). */
  slot: string;
  owner: string;
  text: string;
  changes: Partial<Record<LookKey, LookChange>>;
  words: { from: string; to: string } | null;
  els: NoteElement[];
}

export interface PageNote extends Omit<NoteDetails, "slot" | "owner"> {
  id: string;
  url: string;
}

export interface Shoot {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

/** What the page tells: its notes, and what the human asked there. */
export interface DesignReport {
  rev: number;
  picking: boolean;
  open: string | null;
  notes: PageNote[];
  /** This note's element is on screen with nothing drawn over it: take its picture now. */
  shoot: Shoot | null;
  send: boolean;
}

// ── Reading the page: every field is a claim ───────────────────────────────
type Raw = Record<string, unknown>;
const isRaw = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const MAX_NOTES = 40;
const MAX_ELEMENTS = 20;

function readChange(key: LookKey, raw: unknown): LookChange | null {
  if (!isRaw(raw)) return null;
  const colour = key === "ink" || key === "fill";
  const ok = (value: unknown): value is number | string =>
    colour ? typeof value === "string" && /^#[\da-f]{6}$/i.test(value) : typeof value === "number" && value >= 0 && value <= 1000;
  if (!ok(raw.to) || !(ok(raw.from) || (colour && raw.from === null))) return null;
  const name = typeof raw.name === "string" && /^--[\w-]{1,60}$/.test(raw.name) ? raw.name : null;
  const css = name && (raw.css === `var(${name})` || raw.css === `hsl(var(${name}))`) ? raw.css : null;
  return { from: raw.from as LookChange["from"], to: raw.to, ...(name && css ? { name, css: css as string } : {}) };
}

function readElement(raw: unknown): NoteElement | null {
  if (!isRaw(raw) || typeof raw.selector !== "string" || !raw.selector) return null;
  const styles = isRaw(raw.styles) ? raw.styles : {};
  return {
    selector: raw.selector.slice(0, 600),
    tag: words(raw.tag, 40) || "element",
    name: words(raw.name, 80) || words(raw.tag, 40) || "element",
    text: words(raw.text, 120),
    component: words(raw.component, 80),
    styles: Object.fromEntries(Object.entries(styles).slice(0, 24).map(([name, value]) => [name.slice(0, 40), words(value, 120)])),
    html: words(raw.html, 700),
    box: isRaw(raw.box) ? { x: number(raw.box.x), y: number(raw.box.y), width: number(raw.box.width), height: number(raw.box.height) } : null,
  };
}

function readNote(raw: unknown): PageNote[] {
  if (!isRaw(raw) || typeof raw.id !== "string" || !/^[\w-]{1,80}$/.test(raw.id) || typeof raw.url !== "string") return [];
  const els = (Array.isArray(raw.els) ? raw.els : []).slice(0, MAX_ELEMENTS).flatMap((el) => readElement(el) ?? []);
  if (els.length === 0) return [];
  const changes: NoteDetails["changes"] = {};
  for (const key of LOOK_KEYS) {
    const change = isRaw(raw.changes) ? readChange(key, raw.changes[key]) : null;
    if (change) changes[key] = change;
  }
  const to = isRaw(raw.words) ? words(raw.words.to, 500) : "";
  return [{ id: raw.id, url: raw.url.slice(0, 2000), text: words(raw.text, 4000), changes, words: to && isRaw(raw.words) ? { from: words(raw.words.from, 500), to } : null, els }];
}

export function readDesign(raw: unknown): DesignReport | null {
  if (!isRaw(raw) || raw.action !== "design" || !Array.isArray(raw.notes)) return null;
  const s = isRaw(raw.shoot) ? raw.shoot : null;
  return {
    rev: number(raw.rev),
    picking: raw.picking === true,
    open: typeof raw.open === "string" ? raw.open : null,
    notes: raw.notes.slice(0, MAX_NOTES).flatMap(readNote),
    shoot: s && {
      id: words(s.id, 80),
      x: number(s.x),
      y: number(s.y),
      width: number(s.width),
      height: number(s.height),
      viewportWidth: number(s.viewportWidth),
      viewportHeight: number(s.viewportHeight),
    },
    send: raw.send === true,
  };
}

/** The part of the element on screen; null when a picture would show nothing of it. */
export function shotCrop({ x, y, width, height, viewportWidth, viewportHeight }: Shoot) {
  const [left, top] = [Math.max(0, x), Math.max(0, y)];
  const [right, bottom] = [Math.min(viewportWidth, x + width), Math.min(viewportHeight, y + height)];
  return right - left < 4 || bottom - top < 4 ? null : { x: left, y: top, width: right - left, height: bottom - top, viewportWidth, viewportHeight };
}

/** A note from the page as a pick, over the one Lotus holds: the picture is Lotus's own. */
export function notePick(note: PageNote, at: { slot: string; owner: string }, held?: Pick): Pick {
  const { id, url, ...details } = note;
  const main = note.els[0];
  return {
    id,
    url,
    selector: main.selector,
    tag: main.tag,
    text: main.text || null,
    images: held?.images ?? [],
    attachments: held?.attachments ?? [],
    box: main.box,
    component: main.component || null,
    styles: Object.entries(main.styles).map(([name, value]) => `${name}: ${value}`).join("; ") || null,
    html: main.html || null,
    note: { ...details, slot: at.slot, owner: at.owner },
  };
}

/** Back to what design-mode.js keeps, for a new document. */
export const pageNoteOf = (pick: Pick): PageNote[] =>
  pick.note ? [{ id: pick.id, url: pick.url, text: pick.note.text, changes: pick.note.changes, words: pick.note.words, els: pick.note.els }] : [];

/** Clicked, but nothing asked yet. */
export const isBareNote = ({ note }: Pick): boolean => Boolean(note && !note.text.trim() && !note.words && Object.keys(note.changes).length === 0);

export const notesLabel = (count: number): string => (count === 1 ? "1 note" : `${count} notes`);

// ── A note in words ────────────────────────────────────────────────────────
/** For the agent: `Padding X (padding-left, padding-right): 14px → 22px; …`. */
export function changesFor(changes: NoteDetails["changes"]): string {
  return LOOK_KEYS.flatMap((key) => {
    const change = changes[key];
    if (!change) return [];
    const { label, css, unit } = LOOKS[key];
    const show = (value: LookChange["from"]) => (value === null ? "none" : `${value}${unit}`);
    return [`${label} (${css}): ${show(change.from)} → ${show(change.to)}${change.css ? ` = ${change.css}` : ""}`];
  }).join("; ");
}

/** The same for a person: `Padding X 14 → 22 · Fill #ffffff → --brand-soft`. */
export function shortChanges(changes: string): string {
  return changes
    .split("; ")
    .flatMap((part) => {
      const m = /^(.+?) \([^)]*\): (.+?) → ([^\s]+)(?: = .*?(--[\w-]+).*)?$/.exec(part);
      return m ? [`${m[1]} ${m[2].replace(/px$/, "")} → ${m[4] ?? m[3].replace(/px$/, "")}`] : [];
    })
    .join(" · ");
}

export function summaryOf(note: Omit<NoteDetails, "slot" | "owner" | "text" | "els">): string {
  return [shortChanges(changesFor(note.changes)), note.words && `Text → “${note.words.to}”`].filter(Boolean).join(" · ");
}

/** A note's two lines in the composer. */
export function noteLines(pick: Pick): { top: string; low: string } {
  const note = pick.note;
  if (!note) return { top: pick.tag, low: pick.selector };
  const summary = summaryOf(note);
  const said = note.text.trim();
  const more = note.els.length > 1 ? ` + ${note.els.length - 1} more` : "";
  return { top: said || summary || "Write what should change", low: [note.els[0].name + more, said && summary].filter(Boolean).join(" · ") };
}

/** The note as `<pick />` attributes, still to be escaped. */
export function noteParts({ note }: Pick, n: number): [string, string][] {
  if (!note) return [];
  const changes = changesFor(note.changes);
  const parts: [string, string][] = [["n", String(n)]];
  if (note.text.trim()) parts.push(["note", note.text.trim()]);
  if (changes) parts.push(["changes", changes]);
  if (note.words) parts.push(["words", note.words.to], ["was", note.words.from]);
  if (note.els.length > 1) parts.push(["also", note.els.slice(1).map((el) => el.selector).join(" | ")]);
  return parts;
}

/** Read before the picks, so the agent knows what the attributes ask of it. */
export const NOTES_HINT =
  '<!-- Numbered notes the user left on the page. "note" is what they ask; "changes" and "words" were tried live in the browser and are not in the code yet: make them in the source, with the project\'s own tokens where one fits. "also" = the same note for these elements. -->';

/** A sent note, read back from the message. */
export interface SentNote {
  n: string;
  /** Its words and its changes in one line. */
  says: string;
}

export function sentNote(a: Record<string, string>): SentNote | null {
  if (!a.n) return null;
  const said = [a.note, [a.changes && shortChanges(a.changes), a.words && `Text → “${a.words}”`].filter(Boolean).join(" · ")].filter(Boolean);
  return { n: a.n, says: said.join(said[0]?.match(/[.!?]$/) ? " " : ". ") || a.text || a.element || "This element" };
}
