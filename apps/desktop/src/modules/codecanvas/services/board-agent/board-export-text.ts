import type { Node } from "@xyflow/react";
import type { CanvasShapeNodeData } from "../../types/canvas";
import { textTypographyStyle } from "../canvas-shape-look";
import { SHAPE_DEFAULTS } from "../shape-defaults";
import type { Measure, Scene, TextLine } from "./board-export";
import { nodeRect } from "./board-shapes";

/** Where the words of a shape stand, line by line: the browser lays them out once more, out of sight, with the styles of the canvas. */

let pen: CanvasRenderingContext2D | null = null;
/** From the top of a line of glyphs to its baseline. */
function ascent(px: number, family: string, weight: number): number {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return px * 0.8;
  pen.font = `${weight} ${px}px ${family}`;
  return pen.measureText("x").fontBoundingBoxAscent ?? px * 0.8;
}

/** The lines an element's text broke into. */
function linesIn(element: HTMLElement, colour: string): TextLine[] {
  const text = element.firstChild;
  if (!(text instanceof Text)) return [];
  const { fontFamily, fontSize, fontWeight } = getComputedStyle(element);
  const [px, weight] = [parseFloat(fontSize), Number(fontWeight) || 400];
  const range = document.createRange();
  const found: Array<{ text: string; x: number; top: number }> = [];
  let at = 0;
  for (const char of text.data) {
    range.setStart(text, at);
    at += char.length;
    range.setEnd(text, at);
    const rect = char === "\n" ? undefined : range.getClientRects()[0];
    const line = found.at(-1);
    if (!rect) { if (line && char !== "\n") line.text += char; continue; }
    if (line && Math.abs(line.top - rect.top) < px * 0.6) {
      line.text += char;
      line.x = Math.min(line.x, rect.left);
    } else found.push({ text: char, x: rect.left, top: rect.top });
  }
  const up = ascent(px, fontFamily, weight);
  return found.map((it) => ({ text: it.text.trimEnd(), x: it.x, y: it.top + up, px, family: fontFamily, weight, colour })).filter((it) => it.text);
}

const shifted = (lines: TextLine[], by: { left: number; top: number }) => lines.map((it) => ({ ...it, x: it.x - by.left, y: it.y - by.top }));

/** Runs `job` with something to measure with. `host`: an element inside the canvas, where its styles and fonts count. */
export function measuring<T>(host: HTMLElement, job: (measure: Measure) => T): T {
  const room = document.createElement("div");
  room.setAttribute("aria-hidden", "true");
  room.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none";
  host.append(room);
  const put = (shape: string, w: number, h: number, className: string, text: string) => {
    const box = document.createElement("div");
    box.className = "canvas-shape-node";
    box.dataset.shape = shape;
    box.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px`;
    const label = document.createElement("div");
    label.className = className;
    label.textContent = text;
    box.append(label);
    room.append(box);
    return { box, label };
  };
  try {
    return job({
      label: (node: Node) => {
        const { shape, text = "", style } = node.data as CanvasShapeNodeData;
        const { w, h } = nodeRect(node);
        const { box, label } = put(shape, w, h, "canvas-shape-label", text);
        const { color, ...look } = textTypographyStyle(style, shape === "text" ? "absolute" : "fit");
        Object.assign(label.style, look);
        return shifted(linesIn(label, color), box.getBoundingClientRect());
      },
      tag: (text: string) => {
        const { label } = put("rectangle", 4000, 100, "canvas-shape-arealabel", text);
        const rect = label.getBoundingClientRect();
        const line = shifted(linesIn(label, SHAPE_DEFAULTS.strokeColor), rect)[0];
        return line ? { w: rect.width, h: rect.height, line } : null;
      },
    });
  } finally {
    room.remove();
  }
}

const firstName = (stack: string) => stack.split(",")[0].trim().replace(/^["']|["']$/g, "");

/** True when a rule's `unicode-range` holds one of these letters. */
export function rangeHolds(range: string, letters: ReadonlySet<number>): boolean {
  if (!range.trim()) return true;
  const spans = range.split(",").map((it) => {
    const [from, to] = it.trim().replace(/^u\+/i, "").split("-");
    return [parseInt(from.replace(/\?/g, "0"), 16), parseInt((to ?? from).replace(/\?/g, "f"), 16)];
  });
  return [...letters].some((letter) => spans.some(([from, to]) => letter >= from && letter <= to));
}

const asData = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error ?? new Error("The font could not be read."));
  reader.readAsDataURL(blob);
});
const files = new Map<string, Promise<string>>();

/** `@font-face` rules with the fonts inside, for the letters in the picture: an SVG is opened where Lotus is not. */
export async function fontRules(scene: Scene): Promise<string> {
  const wanted = new Map<string, Set<number>>();
  for (const line of scene.pieces.flatMap((it) => it.lines)) {
    const name = firstName(line.family);
    const letters = wanted.get(name) ?? new Set();
    for (const char of line.text) letters.add(char.codePointAt(0)!);
    wanted.set(name, letters);
  }
  if (wanted.size === 0) return "";
  const found: Array<{ family: string; weight: string; range: string; url: string }> = [];
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; } // another site's sheet
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const get = (name: string) => rule.style.getPropertyValue(name);
      const family = firstName(get("font-family"));
      const letters = wanted.get(family);
      const range = get("unicode-range");
      const file = /url\(\s*["']?([^"')]+)/.exec(get("src"))?.[1];
      if (!letters || !file || !/^(normal)?$/.test(get("font-style")) || !rangeHolds(range, letters)) continue;
      found.push({ family, weight: get("font-weight") || "400", range, url: new URL(file, sheet.href ?? document.baseURI).href });
    }
  }
  const out = await Promise.all(found.map(async ({ family, weight, range, url }) => {
    try {
      if (!files.has(url)) files.set(url, fetch(url).then((answer) => (answer.ok ? answer.blob() : Promise.reject(new Error(String(answer.status))))).then(asData));
      return `@font-face{font-family:"${family}";font-weight:${weight};src:url(${await files.get(url)}) format("woff2")${range ? `;unicode-range:${range}` : ""}}`;
    } catch (error) {
      files.delete(url);
      console.warn("[board-export] a font stays out of the picture", family, error);
      return "";
    }
  }));
  return out.join("");
}
