/**
 * The geometry of the curved Genie (Space Focus minimize/restore), approved in mockups/space-flip-stage.html.
 *
 * A pane picture is cut into N horizontal rows. Each row travels on its own clock: the row nearest the Top Bar
 * leaves first, rows further down follow on a short stagger, so the body streams into the bar like it is being
 * sucked in. Each row RISES first and SLIDES second: its y eases out, its x eases in. The Top Bar is close
 * above the panes but a chip can be far to the side, and a straight path reads as a sideways ribbon (the bug
 * Alwi found in the first mockup); rise-then-slide climbs into the bar and runs along it to the chip.
 *
 * Pure: {@link genieRows} returns rectangles; {@link drawGenieFrame} paints them from a bitmap.
 */

export interface GenieRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** One painted strip: which slice of the source (0..1 from the top) goes where on screen. */
export interface GenieRow {
  /** Top of the slice in the source picture, as a fraction of its height. */
  from: number;
  /** Height of the slice, as a fraction of the source height. */
  span: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

export const GENIE_ROWS = 120;
/** How much later the bottom row leaves than the top row (fraction of the whole run). */
const STAGGER = 0.34;
/** From this progress on the chip takes over: the picture fades as the chip fades in. */
export const GENIE_HANDOFF = 0.78;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Minimize clock: starts moving at once and ends fast, into the chip. */
export const geniePullIn = (t: number) => t * t * (2.2 - 1.2 * t);
/** Restore clock: the mirror, leaves the chip fast and lands soft. */
export const geniePushOut = (t: number) => 1 - geniePullIn(1 - t);

/** Progress of the run (0 = the pane, 1 = the chip) at linear time `t` for a direction. */
export function genieProgress(t: number, direction: "into" | "out"): number {
  const x = clamp01(t);
  return direction === "into" ? geniePullIn(x) : 1 - geniePushOut(x);
}

/** How opaque the picture is at progress `p`: it hands the last stretch over to the chip. */
export function genieAlpha(p: number): number {
  return 1 - smooth(clamp01((p - GENIE_HANDOFF) / (1 - GENIE_HANDOFF)));
}

/** How opaque the chip is at progress `p` (the other half of the hand-off). */
export function genieChipAlpha(p: number): number {
  return smooth(clamp01((p - (GENIE_HANDOFF - 0.06)) / (1 - GENIE_HANDOFF + 0.06)));
}

interface RowPose {
  top: number;
  width: number;
  cx: number;
}

/** Where the row that starts at fraction `u` of the pane is at progress `p`. */
function rowPose(S: GenieRect, T: GenieRect, p: number, u: number): RowPose {
  const q = clamp01((p - u * STAGGER) / (1 - STAGGER));
  const qy = 1 - Math.pow(1 - q, 2.4); // rises early
  const qx = Math.pow(q, 1.7); // slides late
  return {
    top: lerp(S.top + u * S.height, T.top + u * T.height, qy),
    width: lerp(S.width, T.width, smooth(clamp01(q * 1.2))),
    cx: lerp(S.left + S.width / 2, T.left + T.width / 2, qx),
  };
}

/**
 * The rows to paint at progress `p` (0 = the pane at `S`, 1 = the chip at `T`). Each row reaches down to where
 * the next one starts (plus a hair), so no seam opens between rows as they spread apart or land on half pixels.
 */
export function genieRows(S: GenieRect, T: GenieRect, p: number, n = GENIE_ROWS): GenieRow[] {
  const rows: GenieRow[] = [];
  let pose = rowPose(S, T, p, 0);
  for (let i = 0; i < n; i++) {
    const next = rowPose(S, T, p, (i + 1) / n);
    rows.push({
      from: i / n,
      span: 1 / n,
      left: pose.cx - pose.width / 2,
      top: pose.top,
      width: pose.width,
      height: Math.max(0.5, next.top - pose.top) + 1,
    });
    pose = next;
  }
  return rows;
}

/** Paint one frame of the Genie on a 2D context whose units are CSS pixels. */
export function drawGenieFrame(
  ctx: CanvasRenderingContext2D,
  bitmap: CanvasImageSource & { width: number; height: number },
  S: GenieRect,
  T: GenieRect,
  p: number,
): void {
  const { width: bw, height: bh } = bitmap;
  ctx.globalAlpha = genieAlpha(p);
  for (const r of genieRows(S, T, p)) {
    ctx.drawImage(bitmap, 0, r.from * bh, bw, r.span * bh, r.left, r.top, r.width, r.height);
  }
  ctx.globalAlpha = 1;
}
