/**
 * A page on the Board: a real web page the agent wrote, at its real size. Pure text work lives here; what needs a
 * document is in board-page-dom.ts. On the canvas it is a shape of kind "page": `text` is its HTML, `areaLabel` its name.
 */

/** A change to a page: this text becomes that text. */
export interface PageEdit {
  find: string;
  replace: string;
}

/** One part of a page the user pointed at. */
export interface PagePart {
  nodeId: string;
  /** The way to it from the body: which child, then which child of that. */
  path: readonly number[];
  label: string;
  /** What it is made of, in a few words: "radius 10, --brand". */
  note: string;
  color: string;
  x: number;
  y: number;
  w: number;
  h: number;
  html: string;
}

export const MAX_PAGE_LENGTH = 200_000;
const PAGE_SIZE = { w: 390, h: 720 };
const between = (value: number | null, low: number, high: number, other: number) => Math.round(Math.max(low, Math.min(high, value ?? other)));
export const pageSize = (w: number | null, h: number | null) => ({ w: between(w, 200, 2400, PAGE_SIZE.w), h: between(h, 80, 6000, PAGE_SIZE.h) });

const EDIT = /^<{4,}[^\n]*\n([\s\S]*?)^={4,}[^\n]*\n([\s\S]*?)^>{4,}/gm;

export function readEdits(body: string): PageEdit[] {
  return [...body.matchAll(EDIT)].map(([, find, replace]) => ({ find: find.replace(/\n$/, ""), replace: replace.replace(/\n$/, "") })).filter((e) => e.find.trim());
}

/** The one place `find` is in `html`, or null when it is not there or there twice. Spaces and line ends may differ. */
function locate(html: string, find: string): { at: number; length: number } | null {
  const at = html.indexOf(find);
  if (at >= 0) return html.indexOf(find, at + 1) < 0 ? { at, length: find.length } : null;
  const loose = find.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const found = [...html.matchAll(new RegExp(loose, "g"))];
  return found.length === 1 ? { at: found[0].index, length: found[0][0].length } : null;
}

/** The page with all changes made, or null when one does not fit: half a change is worse than none. */
export function applyEdits(html: string, edits: readonly PageEdit[]): string | null {
  let next = html;
  for (const { find, replace } of edits) {
    const place = locate(next, find);
    if (!place) return null;
    next = next.slice(0, place.at) + replace + next.slice(place.at + place.length);
  }
  return next === html ? null : next;
}

const LABELS: ReadonlyArray<[RegExp, string]> = [
  [/^h[1-6]$/, "Title"], [/^(p|span|strong|em|small|b|i)$/, "Text"], [/^label$/, "Label"], [/^(input|textarea|select)$/, "Input"], [/^button$/, "Button"],
  [/^a$/, "Link"], [/^(img|svg|picture|figure)$/, "Picture"], [/^(ul|ol)$/, "List"], [/^(li|tr)$/, "Row"], [/^table$/, "Table"], [/^(td|th)$/, "Cell"],
  [/^nav$/, "Menu"], [/^header$/, "Header"], [/^footer$/, "Footer"], [/^form$/, "Form"],
];
export const partLabel = (tag: string): string => LABELS.find(([test]) => test.test(tag.toLowerCase()))?.[1] ?? "Box";

/** The styles come first and show nothing. Until something does, what the page replaces stays in sight. */
export const pageShows = (html: string): boolean => /<[a-z][^>]*>/i.test(html.replace(/<style[\s\S]*?(<\/style>|$)/gi, ""));

/** What the agent is on right now, from a half-written page. */
export function pageStep(html: string): string {
  const styles = html.lastIndexOf("<style");
  if (!html.trim() || (styles >= 0 && html.indexOf("</style", styles) < 0)) return "Choosing the styles";
  const label = [...html.matchAll(/<([a-z][a-z0-9]*)/g)].map(([, tag]) => partLabel(tag)).findLast((name) => name !== "Box" && name !== "Text");
  return label ? `Building the ${label.toLowerCase()}` : "Building the page";
}

/** Changes to start from, for the part the user picked. */
export function partIdeas(label: string): string[] {
  if (label === "Button") return ["Bigger and round", "Use the outline style"];
  if (label === "Title") return ["Bigger", "Shorter words"];
  if (label === "Input") return ["Taller", "Add an icon"];
  return [];
}
