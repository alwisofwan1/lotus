// Command sheet filter — which rows a query shows, and in what order.
//
// Split out of command-sheet-items.ts (the catalog) so ranking can change without touching the
// list of things ⌘K can do. Like the catalog it is TOTAL: called on every keystroke, never throws.
//
// The 2026-12-19 cleanup (mockups/composer-sheet-clean.html) set the rules below: a short title
// that matches wins over a long one, each kind shows at most three rows under its own heading, and
// a file is offered only when its NAME really contains what was typed.

import { CornerDownLeft, FileCode2 } from "lucide-react";
import { fileNodeNames } from "../file-node/file-node-view";
import { GROUP_ORDER, HUE, type SheetGroup, type SheetItem } from "./command-sheet-model";

/** Does this item survive the current query? Every whitespace-separated part must appear. */
export function matchesSheetQuery(item: SheetItem, query: string): boolean {
  if (!query.trim()) return true;
  const haystack = `${item.title} ${item.detail} ${item.keywords}`.toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).every((part) => haystack.includes(part));
}

/**
 * The always-available last row: send exactly what was typed through the NL pipeline
 * (fast path → planner), which is what the bar did before the sheet existed.
 *
 * Returned only for a non-empty query, because with an empty one there is nothing to send —
 * and its absence is what makes ⌘K-with-no-query behave like a plain command list. The sheet adds
 * "to <target>" from the bar's own target label; the row itself only knows the words.
 */
export function buildSendRow(query: string, run: () => void): SheetItem | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  return {
    id: "send-raw",
    // Quoted so it is unmistakably the user's own words and not a command the catalog invented.
    title: `Send “${trimmed}”`,
    detail: "",
    // Intentionally NOT matched against: this row is appended after filtering, never filtered.
    keywords: "",
    group: "send",
    tag: "SEND",
    Icon: CornerDownLeft,
    hue: HUE.accent,
    action: { kind: "custom", run },
  };
}

/** Rows per kind, in both modes. Three is enough to pick from and short enough to read at once. */
export const SHEET_GROUP_LIMIT = 3;
/** Browse uses the same cap; the name is the one its tests and callers already read. */
export const SHEET_BROWSE_GROUP_LIMIT = SHEET_GROUP_LIMIT;
/** Result rows under a query (the send row comes on top of these). */
export const SHEET_SEARCH_LIMIT = 7;

/**
 * Which kind wins a tie between equal matches when SEARCHING. Not GROUP_ORDER, which is the browse
 * order: there Launch belongs on top, but a typed word that hits "Create Note" and a Factory run
 * equally means the short, built-in command — Factory runs and files are long titles that match by
 * accident far more often.
 */
const SEARCH_PRIOR: Record<SheetGroup, number> = { create: 8, selection: 7, navigate: 6, launch: 5, adopt: 4, tasks: 3, factory: 2, files: 1, send: 0 };

/** Escape a user-typed string for use inside a RegExp. */
function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** WHERE the query lands in a visible title: 50 exact … 20 inside, 0 not in the title at all. */
function titleTier(title: string, q: string): number {
  const t = title.toLowerCase();
  if (t === q) return 50;
  if (t.startsWith(q)) return 40;
  if (new RegExp(`\\b${escapeRe(q)}`).test(t)) return 30; // at a word boundary
  if (t.includes(q)) return 20;
  return 0;
}

/**
 * Relevance, in tiers. `null` means the item does not match at all.
 *
 * The words the user can SEE (title, then detail) outrank the invisible search index. Inside a tier
 * the search prior breaks the tie, then the shorter title: "not" lands at a word start in both
 * "Create Note" and "#4 Agent completion notifications", and the short one is the one meant.
 */
export function scoreSheetMatch(item: SheetItem, query: string): number | null {
  if (!matchesSheetQuery(item, query)) return null;
  const q = query.toLowerCase().trim();
  if (!q) return GROUP_ORDER.send - GROUP_ORDER[item.group];
  let tier = titleTier(item.title, q);
  if (tier === 0 && item.detail.toLowerCase().includes(q)) tier = 10;
  return tier * 1000 + SEARCH_PRIOR[item.group] * 100 + (99 - Math.min(item.title.length, 99));
}

/**
 * The rows to show, in the order to show them.
 *
 *   • BROWSE (⌘K, empty query) — the catalog in its curated group order.
 *   • SEARCH (anything typed) — ranked by relevance, then gathered under their kind's heading.
 *     The kinds are ordered by their best row, so the top row is still the best match.
 *
 * Both modes show at most SHEET_GROUP_LIMIT rows per kind; the first row of a cut group carries
 * `more`, which the heading shows as "+N". The send row is pinned last and never ranked.
 */
export function filterCommandSheetItems(
  items: SheetItem[],
  query: string,
  onSend?: () => void,
  /** Rows from their own source (file search). Under a query they are ranked with the catalog. */
  extraRows: SheetItem[] = [],
): SheetItem[] {
  const send = onSend ? buildSendRow(query, onSend) : null;
  const rows = query.trim() ? searchRows([...items, ...extraRows], query) : browseRows(mergeByGroup(items, extraRows));
  return send ? [...rows, send] : rows;
}

/** File rows a query can bring, before the per-kind cap. */
export const SHEET_FILE_LIMIT = 6;
/** Fewer letters than this match half the project; file rows wait for the third. */
export const SHEET_FILE_MIN_CHARS = 3;

/**
 * Folders whose files are never offered: build output, dependencies and tool logs. The editor's
 * index lists them (it does not read .gitignore), and a `.playwright-mcp/console-….log` row is
 * never what someone typing a word wants.
 */
const IGNORED_DIRS = new Set([".git", ".next", ".playwright-mcp", ".turbo", ".cache", "node_modules", "target", "dist", "build", "out", "coverage"]);

function inIgnoredDir(relativePath: string): boolean {
  const parts = relativePath.split("/");
  for (let i = 0; i < parts.length - 1; i += 1) if (IGNORED_DIRS.has(parts[i])) return true;
  return false;
}

function relativeTo(path: string, rootDir: string): string {
  const root = rootDir.replace(/\/+$/, "");
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

/**
 * "Open file…" rows for a query. Built per query (not part of the catalog) because a project can
 * have 100k+ files. A file matches only when every typed word is IN its name as written — letters
 * scattered across a name ("not" in `co-n-s-o-le…T08.log`) are not a match a person would make.
 * A query with a slash is matched against the path instead. Files that already have a File Node
 * are not offered again.
 */
export function buildFileSheetItems({ query, files, rootDir, onBoard, onOpenFile }: {
  query: string;
  files: readonly string[];
  rootDir: string;
  onBoard: ReadonlySet<string>;
  onOpenFile?: (path: string) => void;
}): SheetItem[] {
  const q = query.toLowerCase().trim();
  if (!onOpenFile || q.length < SHEET_FILE_MIN_CHARS || files.length === 0) return [];
  const words = q.split(/\s+/);
  const byPath = q.includes("/");
  const hits: Array<{ path: string; tier: number; length: number }> = [];
  for (const path of files) {
    if (onBoard.has(path)) continue;
    const rel = relativeTo(path, rootDir);
    if (inIgnoredDir(rel)) continue;
    const name = (byPath ? rel : rel.slice(rel.lastIndexOf("/") + 1)).toLowerCase();
    if (!words.every((word) => name.includes(word))) continue;
    hits.push({ path, tier: words.length === 1 ? titleTier(name, q) : 20, length: rel.length });
  }
  hits.sort((a, b) => b.tier - a.tier || a.length - b.length);
  return hits.slice(0, SHEET_FILE_LIMIT).map((hit) => {
    const { name, dir } = fileNodeNames(hit.path, rootDir);
    return {
      id: `file-${hit.path}`,
      title: name,
      detail: dir,
      keywords: `open file ${relativeTo(hit.path, rootDir)}`,
      group: "files",
      tag: "ADD",
      Icon: FileCode2,
      hue: HUE.info,
      action: { kind: "custom", run: () => onOpenFile(hit.path) },
    } satisfies SheetItem;
  });
}

/**
 * ⌘K's browse list has a "Search project files" row, not only a row per match after typing: the
 * file index is too big to list, so the row is the way in. It does nothing itself; it keeps the
 * sheet open on the bar so the next keystrokes search the project's files.
 */
export function buildOpenFileBrowseRow({ onOpenFile }: { onOpenFile?: (path: string) => void }): SheetItem[] {
  if (!onOpenFile) return [];
  return [{
    id: "file-browse",
    title: "Search project files",
    detail: "Type a name to place its File Node on the board",
    keywords: "open file browse project",
    group: "files",
    tag: "ADD",
    Icon: FileCode2,
    hue: HUE.info,
    action: { kind: "custom", run: () => {}, keepOpen: true },
  } satisfies SheetItem];
}

function mergeByGroup(items: SheetItem[], extra: SheetItem[]): SheetItem[] {
  if (extra.length === 0) return items;
  return [...items, ...extra]
    .map((item, index) => ({ item, index }))
    .sort((a, b) => GROUP_ORDER[a.item.group] - GROUP_ORDER[b.item.group] || a.index - b.index)
    .map((entry) => entry.item);
}

/** True when `filterCommandSheetItems` returned the browse list (nothing typed). */
export function isBrowseMode(query: string): boolean {
  return !query.trim();
}

/** Cap each group, in the order the rows arrive, and mark the first row of a cut group. */
function capGroups(rows: SheetItem[], total = Infinity): SheetItem[] {
  const byGroup = new Map<SheetGroup, SheetItem[]>();
  for (const row of rows) {
    const list = byGroup.get(row.group);
    if (list) list.push(row);
    else byGroup.set(row.group, [row]);
  }
  const out: SheetItem[] = [];
  for (const list of byGroup.values()) {
    const room = Math.min(SHEET_GROUP_LIMIT, total - out.length);
    if (room <= 0) break;
    const shown = list.slice(0, room);
    const more = list.length - shown.length;
    out.push(...(more > 0 ? [{ ...shown[0], more }, ...shown.slice(1)] : shown));
  }
  return out;
}

function browseRows(items: SheetItem[]): SheetItem[] {
  // `items` already arrives in group order, so capping in arrival order keeps both orders.
  return capGroups(items);
}

function searchRows(items: SheetItem[], query: string): SheetItem[] {
  const scored: Array<{ item: SheetItem; score: number }> = [];
  for (const item of items) {
    const score = scoreSheetMatch(item, query);
    if (score !== null) scored.push({ item, score });
  }
  // Array#sort is stable, so equal scores keep the catalog's own order. A Map keeps insertion
  // order, so capGroups then lists the groups by their best row.
  scored.sort((a, b) => b.score - a.score);
  return capGroups(scored.map((s) => s.item), SHEET_SEARCH_LIMIT);
}

/**
 * The hybrid auto-open rule (user decision, 2026-08-28): the sheet opens itself once the query is
 * long enough to be a plausible command AND the catalog actually has something for it.
 *
 * Both halves matter. Without the length floor a single "b" pops a panel over the canvas on the
 * first keystroke of every sentence; without the match requirement free-form prose — the bar's
 * primary job, and what dictation produces — would hold an empty panel open while the user talks.
 * The send row is excluded from "has a match" for exactly that reason: it always matches, so
 * counting it would make the rule vacuous.
 */
export const SHEET_AUTO_OPEN_MIN_CHARS = 2;

export function shouldAutoOpenSheet(items: SheetItem[], query: string): boolean {
  if (query.trim().length < SHEET_AUTO_OPEN_MIN_CHARS) return false;
  // Task rows are titled in the user's own prose, so nearly any sentence would match one and hold
  // the sheet open over it. They are found once the sheet is open (⌘K), never open it themselves.
  return items.some((item) => item.group !== "tasks" && matchesSheetQuery(item, query));
}
