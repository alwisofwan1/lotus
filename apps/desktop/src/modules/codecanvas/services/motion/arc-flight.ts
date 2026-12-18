/**
 * The arc flight for Space Focus minimize / restore, approved in mockups/canvas-minimize-chips.html.
 *
 * One picture of the pane flies along ONE quadratic curve from the pane to its Top Bar chip. The curve dips
 * below both ends first, then rises into the bar (the path Alwi drew), so the pane reads as being tossed up
 * into the bar instead of sliding sideways. The size leads the travel: the pane shrinks early and arrives
 * small, which is what makes the motion feel quick. No warp, no rows: one drawImage per frame.
 *
 * Pure: {@link arcPose} returns where the picture is; {@link drawArcFrame} paints it.
 */

export interface FlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ArcPose extends FlightRect {
  radius: number;
}

export const ARC_MINIMIZE_MS = 360;
export const ARC_RESTORE_MS = 380;
/** Corner radius of a pane, and of a chip. */
const PANE_RADIUS = 14;
const CHIP_RADIUS = 8;
/** From this point of the run on, the picture hands over to the chip (minimize) or the pane (restore). */
export const ARC_HANDOFF = 0.86;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t: number) => t * t * (3 - 2 * t);
export const easeOutQuint = (t: number) => 1 - Math.pow(1 - t, 5);
export const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

/** CSS `cubic-bezier(x1, y1, x2, y2)` at time `t` (Newton steps, then bisection as a fallback). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const at = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  const slope = (a: number, b: number, s: number) => 3 * a * (1 - s) ** 2 + 6 * (b - a) * s * (1 - s) + 3 * (1 - b) * s * s;
  return (t: number) => {
    const x = clamp01(t);
    let s = x;
    for (let i = 0; i < 6; i++) {
      const d = slope(x1, x2, s);
      if (Math.abs(d) < 1e-6) break;
      s = clamp01(s - (at(x1, x2, s) - x) / d);
    }
    if (Math.abs(at(x1, x2, s) - x) > 1e-4) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 30; i++) {
        s = (lo + hi) / 2;
        if (at(x1, x2, s) < x) lo = s;
        else hi = s;
      }
    }
    return at(y1, y2, s);
  };
}

/** The restore clock: the mockup runs the curve backwards on this curve. */
const restoreClock = cubicBezier(0.3, 0, 0.2, 1);

/**
 * How far along the curve the run is at linear time `t` (0..1): 0 = the pane, 1 = the chip. A minimize runs
 * on linear time (its ease lives in the curve); a restore runs the same curve back on `restoreClock`.
 */
export function arcProgress(t: number, direction: "into" | "out"): number {
  const x = clamp01(t);
  return direction === "into" ? x : 1 - restoreClock(x);
}

const centre = (r: FlightRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** The curve's control point: below the lower end, a little toward the pane, so the path dips then rises. */
export function arcControl(pane: FlightRect, chip: FlightRect): { x: number; y: number } {
  const c0 = centre(pane);
  const c2 = centre(chip);
  return { x: (c0.x + c2.x) / 2 + (c0.x - c2.x) * 0.15, y: Math.max(c0.y, c2.y) + Math.min(160, pane.height * 0.18) };
}

/** Where the picture is at curve point `u` (0 = `pane`, 1 = `chip`). */
export function arcPose(pane: FlightRect, chip: FlightRect, u: number): ArcPose {
  const c0 = centre(pane);
  const c2 = centre(chip);
  const c1 = arcControl(pane, chip);
  const v = clamp01(u);
  const p = easeOutQuint(v);
  const s = easeOutExpo(Math.min(1, v * 1.25)); // the size leads the travel
  const x = (1 - p) ** 2 * c0.x + 2 * (1 - p) * p * c1.x + p ** 2 * c2.x;
  const y = (1 - p) ** 2 * c0.y + 2 * (1 - p) * p * c1.y + p ** 2 * c2.y;
  const width = pane.width + (chip.width - pane.width) * s;
  const height = pane.height + (chip.height - pane.height) * s;
  return { left: x - width / 2, top: y - height / 2, width, height, radius: PANE_RADIUS + (CHIP_RADIUS - PANE_RADIUS) * s };
}

/** How opaque the flying picture is at curve point `u`: it lets the chip take the last stretch. */
export function arcAlpha(u: number): number {
  return 1 - smooth(clamp01((u - ARC_HANDOFF) / (1 - ARC_HANDOFF)));
}

/** How opaque the chip is at curve point `u` (the other half of the hand-off). */
export function arcChipAlpha(u: number): number {
  return smooth(clamp01((u - (ARC_HANDOFF - 0.04)) / (1 - ARC_HANDOFF + 0.04)));
}

/** Paint the picture at curve point `u` on a 2D context whose units are CSS pixels. */
export function drawArcFrame(
  ctx: CanvasRenderingContext2D,
  bitmap: CanvasImageSource,
  pane: FlightRect,
  chip: FlightRect,
  u: number,
): void {
  const r = arcPose(pane, chip, u);
  ctx.save();
  ctx.globalAlpha = arcAlpha(u);
  ctx.beginPath();
  ctx.roundRect(r.left, r.top, r.width, r.height, r.radius);
  ctx.clip();
  ctx.drawImage(bitmap, r.left, r.top, r.width, r.height);
  ctx.restore();
}
