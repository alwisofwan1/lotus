import type { Node } from "@xyflow/react";
import type { PaneColors, PanePicture } from "./pane-bitmap";

/**
 * The picture inside a minimized pane's Top Bar chip (mockups/canvas-minimize-chips.html, Dia style): a
 * miniature of the pane BODY, no header, drawn as if the body were {@link BODY_W} px wide and scaled down to
 * cover the chip from its top-left corner. At chip size the text is texture, not reading matter: the shape of a
 * page (a big heading, a paragraph) or of a terminal (short mono lines, a coloured prompt) is what tells the
 * chips apart. The name lives in the tooltip; the kind in the app-icon badge.
 *
 * Drawn from the same pane text as the flight picture (pane-bitmap.ts), not from a DOM copy: a Browser Node is a
 * native WebView with no DOM to copy, so a web chip draws the page title and host as a light page.
 */

export type ChipKind = "terminal" | "web" | "note";

export interface ChipContent {
  kind: ChipKind;
  heading: string;
  lines: string[];
}

/** The width the body is drawn at before it is scaled into the chip. */
const BODY_W = 300;
const MONO = "ui-monospace, SFMono-Regular, Menlo, monospace";
const SANS = "ui-sans-serif, system-ui, -apple-system, sans-serif";
const WEB = { page: "#f6f4ef", ink: "#1d1d24", soft: "#8b8a93", bar: "#e6e2da" };
const PROMPT = /^\s*(❯|\$|>|%|➜)/;

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");

/** The kind of chip a node gets: its badge and its miniature. */
export function chipKind(node: Pick<Node, "type">): ChipKind {
  if (node.type === "browser") return "web";
  if (node.type === "note" || node.type === "file" || node.type === "plan" || node.type === "task") return "note";
  return "terminal";
}

/** What the chip shows for `node`, from the text its pane shows now. */
export function chipContent(node: Node, picture: PanePicture): ChipContent {
  const kind = chipKind(node);
  const d = (node.data ?? {}) as Record<string, unknown>;
  const text = picture.lines.filter((l) => l.trim() !== "");
  if (kind === "web") {
    const url = str(d.url);
    let host = url;
    try {
      host = url ? new URL(url).host : "";
    } catch {
      // not a full URL: show it as it is
    }
    return { kind, heading: str(d.pageTitle) || str(d.title) || picture.label, lines: host ? [host] : [] };
  }
  if (kind === "note") return { kind, heading: text[0] ?? picture.label, lines: text.slice(1) };
  return { kind, heading: "", lines: text };
}

/**
 * Draw `content` into `target` (already sized in device px, `dpr` per CSS px). Leaves `target` blank where 2D is
 * unavailable (jsdom).
 */
export function drawChipPicture(target: HTMLCanvasElement, content: ChipContent, colors: PaneColors, dpr = globalThis.devicePixelRatio || 1): void {
  const g = target.getContext("2d");
  if (!g) return;
  const w = target.width / dpr;
  const h = target.height / dpr;
  const s = w / BODY_W;
  g.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
  const vh = h / s;
  if (content.kind === "web") drawWeb(g, content, vh);
  else if (content.kind === "note") drawNote(g, content, colors, vh);
  else drawTerminal(g, content, colors, vh);
  g.setTransform(1, 0, 0, 1, 0, 0);
}

function fill(g: CanvasRenderingContext2D, color: string, vh: number) {
  g.fillStyle = color;
  g.fillRect(0, 0, BODY_W, vh);
}

function drawTerminal(g: CanvasRenderingContext2D, c: ChipContent, colors: PaneColors, vh: number) {
  fill(g, colors.surface, vh);
  g.font = `13px ${MONO}`;
  let y = 24;
  for (const line of c.lines) {
    if (y > vh + 16) break;
    const prompt = PROMPT.exec(line);
    g.fillStyle = prompt ? colors.tint : colors.text;
    g.globalAlpha = prompt ? 1 : 0.78;
    g.fillText(line, 14, y);
    y += 21;
  }
  g.globalAlpha = 1;
}

function drawNote(g: CanvasRenderingContext2D, c: ChipContent, colors: PaneColors, vh: number) {
  fill(g, colors.surface, vh);
  g.fillStyle = colors.text;
  g.font = `700 24px ${SANS}`;
  g.fillText(c.heading, 16, 38);
  g.font = `15px ${SANS}`;
  g.globalAlpha = 0.72;
  let y = 70;
  for (const line of c.lines) {
    if (y > vh + 16) break;
    g.fillText(line, 16, y);
    y += 24;
  }
  g.globalAlpha = 1;
}

function drawWeb(g: CanvasRenderingContext2D, c: ChipContent, vh: number) {
  fill(g, WEB.page, vh);
  g.fillStyle = WEB.bar;
  g.fillRect(0, 0, BODY_W, 26);
  g.fillStyle = WEB.soft;
  g.font = `12px ${SANS}`;
  if (c.lines[0]) g.fillText(c.lines[0], 14, 17);
  g.fillStyle = WEB.ink;
  g.font = `700 30px ${SANS}`;
  g.fillText(c.heading, 14, 70);
  // A paragraph's worth of grey bars: the shape of a page under its heading.
  g.fillStyle = WEB.bar;
  for (let i = 0, y = 90; y < vh && i < 6; i++, y += 16) g.fillRect(14, y, i % 3 === 2 ? 170 : 260, 8);
}
