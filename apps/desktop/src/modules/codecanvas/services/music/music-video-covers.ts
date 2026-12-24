/**
 * What the video host has to stay under, although it is stacked above it.
 *
 * The host is a child of `document.body` (its iframe cannot be re-parented), while the canvas's
 * floating chrome lives inside `.canvas-center`, which isolates its own stacking context. So no
 * z-index can put the video between a canvas node and the Dock: above the nodes means above the
 * chrome too. Instead the video is cut out where that chrome sits. A cut-out part neither paints
 * nor takes the pointer, so the chrome under it works as if it were on top.
 */

/** Chrome drawn over the canvas nodes, inside `.canvas-center`. The Top Bar is outside it and needs no cut. */
export const VIDEO_COVER_SELECTORS = [
  ".canvas-dock",
  ".canvas-nl-bar",
  ".canvas-sheet",
  ".canvas-tool-rail",
  ".canvas-tool-rail-flyout",
  ".canvas-corner-panel",
  ".canvas-agent-toast",
  ".canvas-intake-notice",
  ".canvas-picker-overlay",
] as const;

/** Chrome fading in or out counts once it can be seen. */
const MIN_COVER_OPACITY = 0.05;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface VideoCover extends Box {
  radius: number;
}

const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
const contains = (a: Box, b: Box) => a.left <= b.left && a.top <= b.top && a.right >= b.right && a.bottom >= b.bottom;

/**
 * Covers that overlap become one box: under `evenodd` a point inside two holes is painted again.
 * One inside the other keeps the outer shape; otherwise the box around both loses its rounding.
 */
export function mergeVideoCovers(covers: readonly VideoCover[]): VideoCover[] {
  const merged: VideoCover[] = [];
  for (const cover of covers) {
    let next = cover;
    for (let i = 0; i < merged.length; i += 1) {
      const other = merged[i];
      if (!overlaps(next, other)) continue;
      if (contains(other, next)) next = other;
      else if (!contains(next, other)) {
        next = {
          left: Math.min(next.left, other.left),
          top: Math.min(next.top, other.top),
          right: Math.max(next.right, other.right),
          bottom: Math.max(next.bottom, other.bottom),
          radius: 0,
        };
      }
      merged.splice(i, 1);
      // The box may have grown into one already passed.
      i = -1;
    }
    merged.push(next);
  }
  return merged;
}

/** The visible chrome that overlaps `video`, in viewport px. */
export function measureVideoCovers(video: Box): VideoCover[] {
  const covers: VideoCover[] = [];
  for (const element of document.querySelectorAll<HTMLElement>(VIDEO_COVER_SELECTORS.join(","))) {
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || !overlaps(rect, video)) continue;
    const style = getComputedStyle(element);
    if (style.visibility === "hidden" || Number.parseFloat(style.opacity || "1") < MIN_COVER_OPACITY) continue;
    covers.push({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
    });
  }
  return mergeVideoCovers(covers);
}

/** Far outside any window, so a hole that leaves the video never paints beyond its edge. */
const FAR = 20000;

/** A `clip-path` for the player that leaves out `covers`; "none" when nothing covers the video. */
export function videoCutoutClipPath(video: Box, covers: readonly VideoCover[]): string {
  if (covers.length === 0) return "none";
  const holes = covers.map((cover) => {
    const l = Math.round(cover.left - video.left);
    const t = Math.round(cover.top - video.top);
    const r = Math.round(cover.right - video.left);
    const b = Math.round(cover.bottom - video.top);
    const q = Math.max(0, Math.min(Math.round(cover.radius), Math.floor((r - l) / 2), Math.floor((b - t) / 2)));
    if (q === 0) return `M${l} ${t}H${r}V${b}H${l}Z`;
    const arc = (x: number, y: number) => `A${q} ${q} 0 0 1 ${x} ${y}`;
    return `M${l + q} ${t}H${r - q}${arc(r, t + q)}V${b - q}${arc(r - q, b)}H${l + q}${arc(l, b - q)}V${t + q}${arc(l + q, t)}Z`;
  });
  return `path(evenodd, "M${-FAR} ${-FAR}H${FAR}V${FAR}H${-FAR}Z${holes.join("")}")`;
}
