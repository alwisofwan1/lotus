/**
 * Pure math for dragging a pane in Space Focus (mockups/canvas-drag-to-topbar.html): where the drop goes and how
 * the ghost eases between a card and a chip. No DOM here, so all of it is testable.
 */

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The chip in the Top Bar (CanvasSpaceThumb THUMB_W × THUMB_H). */
export const GHOST_CHIP = { width: 62, height: 34 } as const;

/** Where the pane may go. `bar` = minimize, `space` = the Space in Focus, `frame` = another Space's pill, `refused` = a Board's pill. */
export type DropZone = { type: "space" } | { type: "bar" } | { type: "frame"; frameId: string } | { type: "refused" };

/** The pointer is in the Top Bar band when it is this close to the top of the window (CSS px). */
export const BAR_BAND_PX = 56;

/** The lifted card: half the pane, never wider than 440 px (Dia lifts a pane to about half its size). */
export function cardSize(full: { width: number; height: number }): { width: number; height: number } {
  const s = Math.min(0.5, 440 / Math.max(1, full.width));
  return { width: full.width * s, height: full.height * s };
}

/** 0 for a full card, 1 for a chip: how far the ghost has turned into a chip. */
export function chipness(width: number, full: { width: number; height: number }): number {
  const card = cardSize(full).width;
  if (card <= GHOST_CHIP.width) return 1;
  return Math.max(0, Math.min(1, 1 - (width - GHOST_CHIP.width) / (card - GHOST_CHIP.width)));
}

/** The share of the way to the target a value moves in a frame of `dtMs`, for a per-60 Hz-frame share `k`. */
export function easeShare(k: number, dtMs: number): number {
  return 1 - Math.pow(1 - k, Math.max(0, dtMs) / 16.7);
}

/**
 * Where a pane dropped at `p` goes among `others` (the other panes, in split order, with their screen boxes):
 * before the pane under the pointer when on its left half, after it on its right half. Off every pane, it
 * goes before the first pane whose box starts after the pointer in reading order (rows top to bottom).
 */
export function insertIndexAt(p: { x: number; y: number }, others: readonly Box[]): number {
  const under = others.findIndex((b) => p.x >= b.left && p.x <= b.left + b.width && p.y >= b.top && p.y <= b.top + b.height);
  if (under >= 0) {
    const b = others[under];
    return p.x > b.left + b.width / 2 ? under + 1 : under;
  }
  const next = others.findIndex((b) => p.y < b.top || (p.y <= b.top + b.height && p.x < b.left + b.width / 2));
  return next < 0 ? others.length : next;
}
