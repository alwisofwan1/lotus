// Before / after: what changed on a page between two readings, and which of it the notes asked for.
// Pure. The page part is scripts/browser/page-proof.js. Elements are compared, not pixels: a card
// that only moved down because a button grew did not change.

import type { NoteElement } from "./design-notes";

/** One element. Short names: a page has thousands. */
export interface PageNode {
  /** Tag, readable name, own words. */
  t: string;
  n: string;
  x: string;
  /** Its looks: an index into `styles`. */
  s: number;
  /** x, y, width, height on the page. */
  b: [number, number, number, number];
  c: PageNode[];
  i?: string;
  /** Under the pointer or in focus: its look is not the page's own. */
  h?: 1;
  /** The notes about it. */
  m?: number[];
}
export interface PageRead {
  url: string;
  width: number;
  height: number;
  /** The window's height, the page zoom, and the colour past the end of the page (empty: none). */
  view: number;
  zoom: number;
  paper: string;
  styles: string[][];
  root: PageNode | null;
}

/** The order of `STYLES` in page-proof.js, as a person reads them. */
const LOOKS = [
  "Text", "Fill", "Background", "Size", "Weight", "Font", "Style", "Letter spacing", "Case", "Line", "Align",
  "Padding top", "Padding right", "Padding bottom", "Padding left", "Margin top", "Margin bottom", "Gap", "Row gap",
  "Radius", "Border", "Border colour", "Shadow", "Opacity", "Direction",
] as const;
const [TEXT_COLOUR, SIZE, LETTER_SPACING, PAD_TOP, PAD_RIGHT, PAD_BOTTOM, PAD_LEFT, GAP, ROW_GAP, BORDER, BORDER_COLOUR] = [0, 3, 7, 11, 12, 13, 14, 17, 18, 20, 21];

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface PageChange {
  /** The note's number as sent; null = nobody asked in a note. */
  n: number | null;
  name: string;
  /** What is different, in one line; empty for a note whose element looks the same. */
  says: string;
  /** Where, on the page after (`side: "after"`) or, for something that is gone, before. */
  boxes: Box[];
  side: "before" | "after";
  /** Words that find it again for an agent. */
  element: string;
}

// ── Reading the answer: the page says it, so every field is checked ────────
type Raw = Record<string, unknown>;
export const isRaw = (value: unknown): value is Raw => typeof value === "object" && value !== null && !Array.isArray(value);
export const words = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
export const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const MAX_DEPTH = 200;

function readNode(raw: unknown, depth = 0): PageNode | null {
  if (!isRaw(raw) || typeof raw.t !== "string" || depth > MAX_DEPTH) return null;
  const b = Array.isArray(raw.b) ? raw.b : [];
  const node: PageNode = {
    t: raw.t.slice(0, 40),
    n: words(raw.n, 80) || raw.t.slice(0, 40),
    x: words(raw.x, 200),
    s: number(raw.s),
    b: [number(b[0]), number(b[1]), number(b[2]), number(b[3])],
    c: (Array.isArray(raw.c) ? raw.c : []).flatMap((child) => readNode(child, depth + 1) ?? []),
  };
  if (typeof raw.i === "string") node.i = raw.i.slice(0, 80);
  if (raw.h === 1) node.h = 1;
  if (Array.isArray(raw.m)) node.m = raw.m.filter((n): n is number => Number.isInteger(n));
  return node;
}

/** The bytes of `browser_preview_proof`: the page as JSON, then its pictures from the top down, each after its length. */
export function unpackProof(bytes: ArrayBuffer): { raw: unknown; pictures: Blob[] } {
  const parts: ArrayBuffer[] = [];
  for (let at = 0; at < bytes.byteLength; ) {
    const end = at + 4 + new DataView(bytes).getUint32(at, true);
    parts.push(bytes.slice(at + 4, end));
    at = end;
  }
  const [json, ...pdfs] = parts;
  return { raw: JSON.parse(new TextDecoder().decode(json)), pictures: pdfs.map((pdf) => new Blob([pdf], { type: "application/pdf" })) };
}

export function readProof(bytes: ArrayBuffer): { page: PageRead; pictures: Blob[] } | null {
  try {
    const { raw, pictures } = unpackProof(bytes);
    if (!isRaw(raw) || typeof raw.url !== "string" || !Array.isArray(raw.styles)) return null;
    const page: PageRead = {
      url: raw.url,
      width: Math.max(1, number(raw.width)),
      height: Math.max(1, number(raw.height)),
      view: number(raw.view),
      zoom: number(raw.zoom),
      paper: words(raw.paper, 80),
      styles: raw.styles.map((looks) => (Array.isArray(looks) ? LOOKS.map((_, i) => words(looks[i], 160)) : LOOKS.map(() => ""))),
      root: readNode(raw.root),
    };
    return { page, pictures };
  } catch {
    return null;
  }
}

// ── Finding each element again ─────────────────────────────────────────────
const allText = (node: PageNode, max = 80): string => {
  let text = node.x;
  for (const child of node.c) {
    if (text.length >= max) break;
    text += ` ${allText(child, max)}`;
  }
  return text.trim().slice(0, max);
};
const kind = (node: PageNode) => `${node.t}#${node.i ?? ""}`;
/** How sure it is that these are one element: 0 = they are not. Classes do not count, they are what an edit changes. */
function likeness(a: PageNode, b: PageNode, ta: string, tb: string): number {
  if (a.i && a.i === b.i) return 5;
  if (a.t !== b.t) return ta !== "" && ta === tb ? 1 : 0;
  return ta === tb ? 4 : a.n === b.n ? 2 : 1;
}
const MAX_PAIRS = 40_000;

/** The children that are the same element, in order. What is left over came or went. */
function pairChildren(a: PageNode[], b: PageNode[]): [PageNode | null, PageNode | null][] {
  if (a.length === b.length && a.every((node, i) => kind(node) === kind(b[i]))) return a.map((node, i) => [node, b[i]]);
  const [ta, tb] = [a.map((node) => allText(node)), b.map((node) => allText(node))];
  if (a.length * b.length > MAX_PAIRS) {
    // Too long to weigh each against each: by place.
    return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i] ?? null, b[i] ?? null]);
  }
  const best = Array.from({ length: a.length + 1 }, () => new Float64Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const like = likeness(a[i], b[j], ta[i], tb[j]);
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], like ? like + best[i + 1][j + 1] : 0);
    }
  }
  const pairs: [PageNode | null, PageNode | null][] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const like = i < a.length && j < b.length ? likeness(a[i], b[j], ta[i], tb[j]) : 0;
    if (like && best[i][j] === like + best[i + 1][j + 1]) pairs.push([a[i++], b[j++]]);
    else if (j >= b.length || (i < a.length && best[i][j] === best[i + 1][j])) pairs.push([a[i++], null]);
    else pairs.push([null, b[j++]]);
  }
  return pairs;
}

// ── What is different ──────────────────────────────────────────────────────
const two = (n: string) => Math.round(Number(n)).toString(16).padStart(2, "0");
function shown(value: string): string {
  const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(value);
  if (rgb) return rgb[4] === "0" ? "none" : `#${two(rgb[1])}${two(rgb[2])}${two(rgb[3])}${rgb[4] ? ` ${Math.round(Number(rgb[4]) * 100)}%` : ""}`;
  const text = value.replace(/^([\d.]+)px$/, (_, n: string) => String(Math.round(Number(n) * 10) / 10));
  return text.length > 24 ? "" : text;
}
const PAD_X = [PAD_LEFT, PAD_RIGHT];
const PAD_Y = [PAD_TOP, PAD_BOTTOM];
const NORMAL = /^(normal|0px|auto)$/;

/** The looks that differ, as lines: `Size 13 → 16`. */
function looksChanged(a: string[], b: string[]): string[] {
  const differs = (i: number) => a[i] !== b[i] && !(NORMAL.test(a[i]) && NORMAL.test(b[i]));
  const line = (label: string, i: number) => {
    const [from, to] = [shown(a[i]), shown(b[i])];
    return from && to && from !== to ? `${label} ${from} → ${to}` : label;
  };
  const done = new Set<number>();
  const out: string[] = [];
  for (const [i, label] of LOOKS.entries()) {
    if (done.has(i) || !differs(i)) continue;
    // These follow another look; said once is enough.
    if (i === LETTER_SPACING && differs(SIZE)) continue;
    if (i === BORDER_COLOUR && (b[BORDER] === "0px" || b[BORDER] === "" || (differs(TEXT_COLOUR) && b[i] === b[TEXT_COLOUR]))) continue;
    if (i === ROW_GAP && differs(GAP) && a[i] === a[GAP] && b[i] === b[GAP]) continue;
    const both = [PAD_X, PAD_Y].find((pair) => pair.includes(i));
    if (both && a[both[0]] === a[both[1]] && b[both[0]] === b[both[1]]) {
      both.forEach((side) => done.add(side));
      out.push(line(both === PAD_X ? "Padding X" : "Padding Y", i));
      continue;
    }
    out.push(line(label, i));
  }
  return out;
}

const quoted = (text: string) => `“${text.length > 40 ? `${text.slice(0, 39)}…` : text}”`;

interface Found {
  /** A place in the tree after (or before, for what is gone), to know it in another comparison. */
  at: string;
  node: PageNode;
  lines: string[];
  notes: number[];
  side: "before" | "after";
}
interface Compared {
  found: Found[];
  /** Each note's element, where it is now. */
  marked: Map<number, { before: PageNode; after: PageNode | null }[]>;
}

function walkBoth(before: PageRead, after: PageRead): Compared {
  const found: Found[] = [];
  const marked: Compared["marked"] = new Map();
  const mark = (a: PageNode, b: PageNode | null) => a.m?.forEach((n) => marked.set(n, [...(marked.get(n) ?? []), { before: a, after: b }]));
  /** A removed part still holds the elements of its notes. */
  const markInside = (a: PageNode) => {
    mark(a, null);
    a.c.forEach(markInside);
  };
  const visit = (a: PageNode, b: PageNode, at: string, inside: number[], over: string[]) => {
    mark(a, b);
    const notes = [...inside, ...(a.m ?? [])];
    let handed = over;
    if (!a.h === !b.h) {
      const lines = looksChanged(before.styles[a.s] ?? [], after.styles[b.s] ?? []);
      const own = lines.filter((line) => !over.includes(line));
      if (a.x !== b.x) own.unshift(a.t === "img" ? "Picture" : a.t === "svg" ? "Icon" : a.x && b.x ? `${quoted(a.x)} → ${quoted(b.x)}` : b.x ? `Text ${quoted(b.x)}` : `Text ${quoted(a.x)} gone`);
      if (own.length > 0) found.push({ at, node: b, lines: own, notes, side: "after" });
      // A colour or size handed down is one change, not one for each child.
      handed = [...over, ...lines];
    }
    // Added next to a note's element ("put a line under this"): that note asked for it.
    const beside = [...notes, ...a.c.flatMap((child) => child.m ?? [])];
    pairChildren(a.c, b.c).forEach(([was, now], i) => {
      if (was && now) return visit(was, now, `${at}.${i}`, notes, handed);
      const node = (now ?? was)!;
      if (was) markInside(was);
      const text = allText(node, 60);
      const own = was?.m ?? [];
      found.push({ at: `${at}.${i}${now ? "" : "-"}`, node, lines: [`${now ? "Added" : "Removed"}${text ? ` ${quoted(text)}` : ""}`], notes: own.length ? own : beside, side: now ? "after" : "before" });
    });
  };
  if (before.root && after.root) visit(before.root, after.root, "0", [], []);
  return { found, marked };
}

const boxOf = ({ b: [x, y, width, height] }: PageNode): Box => ({ x, y, width, height });
const drawn = (node: PageNode) => node.b[2] > 0 && node.b[3] > 0;
const TAG_NAMES: Record<string, string> = { button: "Button", a: "Link", img: "Image", svg: "Icon", p: "Text", span: "Text", input: "Field", textarea: "Field", select: "Field", nav: "Menu", ul: "List", ol: "List", li: "List item", table: "Table", footer: "Footer", header: "Header", form: "Form", section: "Section", video: "Video", body: "Page", label: "Label" };
/** A short name a person knows it by. */
export function plainName(tag: string, name: string, fill?: string): string {
  if (/^h[1-6]$/.test(tag)) return "Heading";
  if (tag === "a" && fill && shown(fill) !== "none") return "Button";
  return TAG_NAMES[tag] ?? name;
}

/** The elements that change by themselves: what differs between two readings with no work between. */
export function restless(first: PageRead, second: PageRead): ReadonlySet<string> {
  return new Set(walkBoth(first, second).found.map((it) => it.at));
}

/** A fingerprint of what changed, to see that the page has come to rest. */
export function changeKey(before: PageRead, after: PageRead): string {
  return walkBoth(before, after).found.map((it) => `${it.at}:${it.lines.join(",")}`).join("\n");
}

/** Zoom rounds to a pixel. */
const sameWidth = (a: PageRead, b: PageRead) => Math.abs(a.width - b.width) <= 1;
/** Laid out for one window: the height counts too, a page may fill it. */
export const sameWindow = (a: PageRead, b: PageRead) => sameWidth(a, b) && Math.abs(a.view - b.view) <= 1 && Math.abs(a.zoom - b.zoom) < 0.001;

const MAX_EXTRAS = 12;
export interface AskedNote {
  n: number;
  els: Pick<NoteElement, "selector" | "tag" | "name">[];
}

/**
 * What changed, the notes first. `moving` are places in the page after that change by themselves.
 * A window of another width lays the page out anew: then only the notes' own elements are judged.
 */
export function compareProof(before: PageRead, after: PageRead, notes: readonly AskedNote[], moving: ReadonlySet<string> = new Set()): PageChange[] {
  const { found, marked } = walkBoth(before, after);
  const asked = notes.map((note, i): PageChange => {
    const mine = found.filter((it) => it.notes.includes(i));
    const places = marked.get(i) ?? [];
    const now = places.flatMap((it) => (it.after && drawn(it.after) ? [it.after] : []));
    const lines = [...new Set(mine.flatMap((it) => it.lines))];
    const sized = places.find((it) => it.after && (Math.abs(it.after.b[2] - it.before.b[2]) > 1 || Math.abs(it.after.b[3] - it.before.b[3]) > 1));
    if (lines.length === 0 && sized?.after && sameWidth(before, after)) lines.push(`${sized.before.b[2]} × ${sized.before.b[3]} → ${sized.after.b[2]} × ${sized.after.b[3]}`);
    const gone = now.length === 0;
    const main = places[0] && (places[0].after ?? places[0].before);
    const fill = main && (places[0].after ? after : before).styles[main.s]?.[1];
    return {
      n: note.n,
      name: plainName(note.els[0]?.tag ?? "", note.els[0]?.name ?? "Element", fill),
      says: lines.slice(0, 6).join(" · "),
      boxes: (gone ? places.map((it) => it.before).filter(drawn) : now).map(boxOf),
      side: gone ? "before" : "after",
      element: note.els[0]?.selector ?? "",
    };
  });
  if (!sameWidth(before, after)) return asked;
  const extras = new Map<string, PageChange>();
  for (const it of found) {
    if (it.notes.length > 0 || moving.has(it.at) || !drawn(it.node)) continue;
    const says = it.lines.join(" · ");
    // The same change on a row of cards is one change.
    const key = it.side + it.node.t + (/^(Added|Removed|“|Text “)/.test(says) ? it.at : says);
    const known = extras.get(key);
    if (known) known.boxes.push(boxOf(it.node));
    else if (extras.size < MAX_EXTRAS) {
      const text = allText(it.node, 60);
      extras.set(key, { n: null, name: plainName(it.node.t, it.node.n), says, boxes: [boxOf(it.node)], side: it.side, element: text ? `${it.node.n} ${quoted(text)}` : it.node.n });
    }
  }
  return [...asked, ...extras.values()];
}

/** The changes a person can see: a note whose element looks the same is not one. */
export const seenChanges = (changes: readonly PageChange[]) => changes.filter((change) => change.says !== "");

/** `/pricing`, or the file's name. */
export function pagePath(url: string): string {
  try {
    const at = new URL(url);
    return at.protocol === "file:" ? decodeURIComponent(at.pathname.split("/").at(-1) ?? "") : at.pathname;
  } catch {
    return url;
  }
}

export const samePage = (a: string, b: string) => a.split("#")[0] === b.split("#")[0];

export const undoAsk = (change: PageChange, url: string) =>
  `Put this back as it was on ${pagePath(url)}. I did not ask for this change: ${change.element}: ${change.says}.`;
