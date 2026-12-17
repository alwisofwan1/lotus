/**
 * A Space's split as stored on its Frame (`data.split`, persisted). No imports on purpose: the save, the load
 * and the board types read it without pulling in the tiling. The behaviour lives in canvas-frame-split.ts.
 */
export interface FrameSplit {
  /** Window member ids in split order. Members not listed follow in reading order; stale ids are skipped. */
  order: string[];
  /** Relative row heights, top to bottom. */
  rows?: number[];
  /** Per row, relative slot widths, left to right. */
  cols?: number[][];
  /**
   * Window member ids minimized to the Top Bar (Space Focus only). They keep their place in `order`, so a
   * restore puts them back where they were; the tiling skips them only while their Space is in Focus.
   */
  minimized?: string[];
}

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const weightList = (raw: unknown): number[] | null =>
  Array.isArray(raw) && raw.length > 0 && raw.every(positive) ? (raw as number[]) : null;

/** A stored split, validated; undefined when nothing usable is left. Used by load, save and the tiling. */
export function normalizeFrameSplit(raw: unknown): FrameSplit | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { order?: unknown; rows?: unknown; cols?: unknown; minimized?: unknown };
  const ids = (v: unknown) => (Array.isArray(v) ? v.filter((id): id is string => typeof id === "string" && id.length > 0) : []);
  const order = ids(r.order);
  if (order.length === 0) return undefined;
  const minimized = [...new Set(ids(r.minimized))];
  const rows = weightList(r.rows);
  const cols = Array.isArray(r.cols) && r.cols.length > 0 ? r.cols.map(weightList) : null;
  return {
    order,
    ...(rows ? { rows } : {}),
    ...(cols && cols.every((c) => c !== null) ? { cols: cols as number[][] } : {}),
    ...(minimized.length > 0 ? { minimized } : {}),
  };
}
