/**
 * Ink for light paper. A Board is dark, so its ink starts out white and its fills are dark tints. On light paper the
 * light and the dark change places, and a colour keeps its hue but gets dark enough to read.
 */

type Rgba = [r: number, g: number, b: number, a: number];

function parse(colour: string): Rgba | null {
  const hex = /^#([0-9a-f]{3,8})$/i.exec(colour.trim())?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    if (full.length !== 6 && full.length !== 8) return null;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), full.length === 8 ? n(6) / 255 : 1];
  }
  const parts = /^rgba?\(([^)]+)\)$/i.exec(colour.trim())?.[1].split(/[\s,/]+/).filter(Boolean).map((it) => (it.endsWith("%") ? parseFloat(it) / 100 : parseFloat(it)));
  return parts && parts.length >= 3 && parts.every(Number.isFinite) ? [parts[0], parts[1], parts[2], parts[3] ?? 1] : null;
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => Math.round(255 * Math.max(0, Math.min(1, c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)));

/** OKLab: a step in its lightness looks like the same step in every hue. */
function toLab([r, g, b]: Rgba): [number, number, number] {
  const [R, G, B] = [r, g, b].map((c) => linear(c / 255));
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function fromLab(L: number, a: number, b: number): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

/** Dark enough for a thin line on white, still clearly its own colour. */
const MOST = 0.6;
const known = new Map<string, string>();

/** The same ink for light paper. A colour it cannot read stays as it is. */
export function onLightPaper(colour: string): string {
  const had = known.get(colour);
  if (had) return had;
  const rgba = parse(colour);
  let out = colour;
  if (rgba) {
    const [L, a, b] = toLab(rgba);
    const vivid = Math.hypot(a, b) > 0.05 && L > 0.45;
    const [r, g, bl] = fromLab(vivid ? Math.min(L, MOST) : Math.max(0.24, Math.min(0.98, 1.2 - L)), a, b);
    out = rgba[3] === 1 ? `#${[r, g, bl].map((n) => n.toString(16).padStart(2, "0")).join("")}` : `rgba(${r}, ${g}, ${bl}, ${Math.round(rgba[3] * 1000) / 1000})`;
  }
  known.set(colour, out);
  return out;
}
