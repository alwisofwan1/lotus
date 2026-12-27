import { PAPER, pngScale, type Paper, type Piece, type Scene, type Stroke, type TextLine } from "./board-export";
import { onLightPaper } from "./board-export-ink";

/** A scene as SVG text, and on a canvas. Both read the same description, so both look the same. */

/** What stands in a page or a picture on the Board, drawn from the top down. */
export interface Print {
  /** Under it, where it shows nothing itself. */
  paper: string | null;
  images: HTMLImageElement[];
  /** One picture that fills its box, whatever its own shape. */
  fills?: boolean;
}
export type Prints = ReadonlyMap<string, Print>;

/** Clear paper starts with dark ink too: most places a picture goes to are white. */
export const inkFor = (paper: Paper) => (paper === "dark" || paper === "pale" ? (colour: string) => colour : onLightPaper);
const cornersOf = (piece: Piece) => (piece.page ? 6 : 4);

const safe = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const n = (value: number) => String(Math.round(value * 100) / 100);

const strokeSvg = ({ d, stroke, width, dash, fill }: Stroke, ink: (c: string) => string) => `<path d="${safe(d)}" fill="${fill ? safe(ink(fill)) : "none"}"${stroke ? ` stroke="${safe(ink(stroke))}" stroke-width="${n(width)}" stroke-linecap="round"` : ""}${dash ? ` stroke-dasharray="${safe(dash)}"` : ""}/>`;
const lineSvg = (it: TextLine, ink: (c: string) => string) => `<text x="${n(it.x)}" y="${n(it.y)}" font-family="${safe(it.family)}" font-size="${n(it.px)}"${it.weight === 400 ? "" : ` font-weight="${it.weight}"`} fill="${safe(ink(it.colour))}" xml:space="preserve">${safe(it.text)}</text>`;

/** One piece at its place on the Board. `picture`: an address for what stands in its box. */
export function pieceSvg(piece: Piece, paper: Paper, picture: string | null): string {
  const { box: { x, y, w, h }, turn, opacity } = piece;
  const ink = inkFor(paper);
  const r = cornersOf(piece);
  const held = picture ? `<svg width="${n(w)}" height="${n(h)}"><defs><clipPath id="c-${safe(piece.id)}"><rect width="${n(w)}" height="${n(h)}" rx="${r}"/></clipPath></defs><image width="${n(w)}" height="${n(h)}" preserveAspectRatio="none" clip-path="url(#c-${safe(piece.id)})" href="${safe(picture)}"/></svg>` : "";
  return `<g transform="translate(${n(x)} ${n(y)})${turn ? ` rotate(${n(turn)} ${n(w / 2)} ${n(h / 2)})` : ""}"${opacity < 1 ? ` opacity="${opacity}"` : ""}>${held}${piece.strokes.map((it) => strokeSvg(it, ink)).join("")}${piece.lines.map((it) => lineSvg(it, ink)).join("")}</g>`;
}

/** The whole picture as a file. Pages and pictures go in as PNG. */
export function sceneSvg(scene: Scene, paper: Paper, fonts: string, pictures: ReadonlyMap<string, string>): string {
  const { x, y, w, h } = scene.box;
  const ground = PAPER[paper];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">${fonts ? `<style>${fonts}</style>` : ""}${ground ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${ground}"/>` : ""}${scene.pieces.map((it) => pieceSvg(it, paper, pictures.get(it.id) ?? null)).join("")}</svg>`;
}

function print(g: CanvasRenderingContext2D, { paper, images, fills }: Print, w: number, h: number, r: number) {
  g.save();
  g.beginPath();
  g.roundRect(0, 0, w, h, r);
  g.clip();
  if (paper) {
    g.fillStyle = paper;
    g.fillRect(0, 0, w, h);
  }
  // A long page comes in parts, each as wide as the box.
  let top = 0;
  for (const image of images) {
    const tall = fills ? h : (image.naturalHeight * w) / (image.naturalWidth || w);
    g.drawImage(image, 0, top, w, tall);
    top += tall;
  }
  g.restore();
}

function surface(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const g = canvas.getContext("2d");
  if (!g) throw new Error("The picture could not be drawn.");
  g.imageSmoothingQuality = "high";
  return [canvas, g];
}

const blobOf = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture is too large."))), "image/png"));

/** The whole picture as PNG, `wanted` times its size on the Board. */
export async function scenePng(scene: Scene, paper: Paper, wanted: number, prints: Prints): Promise<Blob> {
  const { x, y, w, h } = scene.box;
  const k = pngScale(scene.box, wanted);
  // A canvas does not wait for a font.
  await Promise.all([...new Set(scene.pieces.flatMap((it) => it.lines.map((line) => `${line.weight} ${line.px}px ${line.family}`)))].map((font) => document.fonts.load(font).catch(() => [])));
  const [canvas, g] = surface(w * k, h * k);
  const ink = inkFor(paper);
  g.scale(k, k);
  if (PAPER[paper]) {
    g.fillStyle = PAPER[paper];
    g.fillRect(0, 0, w, h);
  }
  g.translate(-x, -y);
  g.lineCap = "round";
  for (const piece of scene.pieces) {
    const { box, turn } = piece;
    g.save();
    g.translate(box.x, box.y);
    if (turn) {
      g.translate(box.w / 2, box.h / 2);
      g.rotate((turn * Math.PI) / 180);
      g.translate(-box.w / 2, -box.h / 2);
    }
    g.globalAlpha = piece.opacity;
    const held = prints.get(piece.id);
    if (held) print(g, held, box.w, box.h, cornersOf(piece));
    for (const it of piece.strokes) {
      const path = new Path2D(it.d);
      if (it.fill) {
        g.fillStyle = ink(it.fill);
        g.fill(path);
      }
      if (it.stroke) {
        g.strokeStyle = ink(it.stroke);
        g.lineWidth = it.width;
        g.setLineDash(it.dash ? it.dash.split(" ").map(Number) : []);
        g.stroke(path);
      }
    }
    for (const it of piece.lines) {
      g.font = `${it.weight} ${it.px}px ${it.family}`;
      g.fillStyle = ink(it.colour);
      g.fillText(it.text, it.x, it.y);
    }
    g.restore();
  }
  return blobOf(canvas);
}

/** One page or picture alone, as PNG with square corners: the SVG rounds them. */
export async function printPng(held: Print, w: number, h: number, wanted: number): Promise<Blob> {
  const k = pngScale({ w, h }, wanted);
  const [canvas, g] = surface(w * k, h * k);
  g.scale(k, k);
  print(g, held, w, h, 0);
  return blobOf(canvas);
}
