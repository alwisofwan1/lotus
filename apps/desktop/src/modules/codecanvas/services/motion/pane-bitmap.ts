/**
 * A picture of a pane for the Genie and the Top Bar chip, drawn on a <canvas> from what the pane shows as text.
 *
 * Why not a real screenshot: a terminal draws with the DOM renderer, an agent with React, a Browser Node is a
 * native WebView outside the DOM. The engine has no cheap "copy this element" (and the 48-clone strip Genie
 * froze the app for 3-4 s, plans/space-focus/DIAGNOSIS.md). The pane's own text, in its own font and colours,
 * reads as the pane at Genie speed and in a 22 px chip, and costs one fillText per visible line.
 *
 * The visible text comes from the terminal rows when there are some (`.xterm-rows`), else from the pane body.
 */

export interface PanePicture {
  label: string;
  lines: string[];
}

export interface PaneColors {
  surface: string;
  text: string;
  tint: string;
}

const MAX_LINES = 60;
const BODY_FONT = 12.5;
const LINE_HEIGHT = 20.6;
const HEADER_H = 38;
const RADIUS = 14;

/** The text a pane shows now, top first, trimmed of trailing blanks. */
export function panePicture(pane: HTMLElement, label: string): PanePicture {
  const rows = pane.querySelector(".xterm-rows");
  let lines: string[];
  if (rows && rows.children.length > 0) {
    lines = Array.from(rows.children, (row) => (row.textContent ?? "").replace(/\u00a0/g, " ").trimEnd());
  } else {
    const body = pane.querySelector<HTMLElement>(".canvas-node-body") ?? pane;
    lines = (body.innerText ?? body.textContent ?? "").split("\n").map((l) => l.trimEnd());
  }
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return { label, lines: lines.slice(0, MAX_LINES) };
}

/**
 * Resolve a CSS colour expression (a token, a color-mix) in `scope` to something a canvas can paint. Give the
 * token its own fallback (`var(--x, #fff)`): a browser resolves an unknown token to the inherited colour, which
 * cannot be told apart from a real one. `fallback` covers engines that do not resolve `var()` at all (jsdom).
 */
export function resolveColor(scope: Element, css: string, fallback: string): string {
  const doc = scope.ownerDocument;
  const probe = doc.createElement("span");
  probe.style.display = "none";
  probe.style.color = css;
  scope.appendChild(probe);
  const value = doc.defaultView?.getComputedStyle(probe).color ?? "";
  probe.remove();
  return value && !value.includes("var(") ? value : fallback;
}

/** The pane's colours, read from the canvas tokens where it lives. */
export function paneColors(pane: Element): PaneColors {
  return {
    surface: resolveColor(pane, "var(--node-floor-solid, #16151d)", "#16151d"),
    text: resolveColor(pane, "var(--canvas-text, #f7f2ea)", "#f7f2ea"),
    tint: resolveColor(pane, "var(--space-focus-tint, var(--canvas-text, #a3e635))", "#a3e635"),
  };
}

/**
 * Draw `picture` at `width`×`height` CSS px (`scale` = on-screen zoom, so fonts match the pane). Returns the
 * canvas even where 2D is unavailable (jsdom): it is then blank, and the Genie still has a size to work with.
 */
export function drawPaneBitmap(
  picture: PanePicture,
  colors: PaneColors,
  { width, height, scale = 1, dpr = globalThis.devicePixelRatio || 1 }: { width: number; height: number; scale?: number; dpr?: number },
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const g = canvas.getContext("2d");
  if (!g) return canvas;
  g.scale(dpr, dpr);
  const s = scale;
  g.beginPath();
  g.roundRect(0.5, 0.5, width - 1, height - 1, RADIUS * s);
  g.fillStyle = colors.surface;
  g.fill();
  g.globalAlpha = 0.5;
  g.strokeStyle = colors.tint;
  g.lineWidth = 1;
  g.stroke();
  g.globalAlpha = 1;
  g.save();
  g.clip();
  g.fillStyle = colors.text;
  g.font = `600 ${13 * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  g.fillText(picture.label, 14 * s, 23 * s);
  g.font = `${BODY_FONT * s}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  g.globalAlpha = 0.86;
  let y = (HEADER_H + 18) * s;
  for (const line of picture.lines) {
    if (y > height) break;
    if (line) g.fillText(line, 14 * s, y);
    y += LINE_HEIGHT * s;
  }
  g.restore();
  return canvas;
}

/** A small copy of a pane bitmap for a chip: its top-left corner, cropped to the chip's aspect. */
export function drawPaneThumb(target: HTMLCanvasElement, source: HTMLCanvasElement): void {
  const g = target.getContext("2d");
  if (!g || source.width === 0) return;
  const aspect = target.height / target.width;
  const sw = source.width;
  const sh = Math.min(source.height, sw * aspect);
  g.clearRect(0, 0, target.width, target.height);
  g.drawImage(source, 0, 0, sw, sh, 0, 0, target.width, target.height);
}
