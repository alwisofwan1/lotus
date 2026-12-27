import { MAX_PAGE_LENGTH, pageSize, readEdits, type PageEdit } from "./board-page";
import { readShape, type BoardShape } from "./board-shapes";

/**
 * A drawing inside a reply. The first line of its block is JSON about the drawing itself. Then: ```board has one JSON
 * shape per line, ```page the HTML of a page, ```edit changes to a page that is on the Board.
 */
export interface BoardDrawing {
  title: string;
  /** Its size and how many shapes it will have, said before the first shape, so it can be placed and its progress shown. */
  w: number | null;
  h: number | null;
  count: number | null;
  /** The drawing it takes the place of: "D2" from the list the agent was given, or "selection". */
  replace: string | null;
  /** Drawn onto what is there, in Board coordinates. */
  add: boolean;
  /** A page is one shape that holds its HTML; an edit has none. */
  shapes: BoardShape[];
  kind?: "page" | "edit";
  edits?: PageEdit[];
}

export const isDrawn = (drawing: BoardDrawing): boolean => drawing.shapes.length > 0 || Boolean(drawing.edits?.length);

export interface BoardReply {
  say: string;
  drawing: BoardDrawing | null;
}

export const MAX_BOARD_SHAPES = 150;
const FENCE = /```(board|page|edit)\b[^\n]*\n/;

function parseLine(line: string): Record<string, unknown> | null {
  const text = line.trim().replace(/,$/, "");
  if (!text.startsWith("{")) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function readAbout(drawing: BoardDrawing, raw: Record<string, unknown>) {
  const positive = (v: unknown) => (typeof v === "number" && v > 0 && v < 8000 ? v : null);
  if (typeof raw.title === "string" && raw.title.trim()) drawing.title = raw.title.trim().slice(0, 80);
  drawing.w = positive(raw.w);
  drawing.h = positive(raw.h);
  drawing.count = positive(raw.count);
  drawing.replace = typeof raw.replace === "string" && raw.replace.trim() ? raw.replace.trim() : null;
  drawing.add = raw.add === true;
}

/** Reads a reply, also a half-written one: `done` false leaves out the line still being written. */
export function parseBoardReply(text: string, done: boolean): BoardReply {
  const open = FENCE.exec(text);
  // A fence still being written must not flash as text.
  if (!open) return { say: (done ? text : text.replace(/`{1,3}\w*$/, "")).trim(), drawing: null };
  const before = text.slice(0, open.index);
  const rest = text.slice(open.index + open[0].length);
  const close = /^```[^\S\n]*$/m.exec(rest);
  const body = close ? rest.slice(0, close.index) : rest;
  // One drawing per reply: a second block would land on top of the first.
  const after = close ? rest.slice(close.index + close[0].length).replace(/```(?:board|page|edit)\b[\s\S]*?(?:^```\s*$|$(?![\s\S]))/gm, "") : "";
  const lines = body.split("\n");
  if (!close && !done) lines.pop();

  const drawing: BoardDrawing = { title: "Drawing", w: null, h: null, count: null, replace: null, add: false, shapes: [] };
  const say = [before, after].map((s) => s.trim()).filter(Boolean).join("\n\n");
  if (open[1] !== "board") {
    drawing.kind = open[1] as "page" | "edit";
    const about = parseLine(body.split("\n", 1)[0]);
    if (about) readAbout(drawing, about);
    // Without its first line the page still has its HTML; a first line half written has none yet.
    const content = about ? body.slice(body.indexOf("\n") + 1 || body.length) : body.trimStart().startsWith("{") ? "" : body;
    if (drawing.kind === "edit") return { say, drawing: { ...drawing, edits: close || done ? readEdits(content) : [] } };
    const html = content.replace(/\n`{1,3}$/, "").slice(0, MAX_PAGE_LENGTH);
    const size = pageSize(drawing.w, drawing.h);
    return { say, drawing: { ...drawing, ...size, count: null, shapes: about || html.trim() ? [{ k: "page", x: 0, y: 0, ...size, text: html, title: drawing.title }] : [] } };
  }
  for (const line of lines) {
    const raw = parseLine(line);
    if (!raw) continue;
    if (!("k" in raw)) {
      readAbout(drawing, raw);
      continue;
    }
    const shape = drawing.shapes.length < MAX_BOARD_SHAPES ? readShape(raw) : null;
    if (shape) drawing.shapes.push(shape);
  }
  return { say, drawing };
}
