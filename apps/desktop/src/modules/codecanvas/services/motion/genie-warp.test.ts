import { describe, expect, it } from "vitest";
import { genieAlpha, genieChipAlpha, genieProgress, genieRows } from "./genie-warp";

// A pane low on the left, a chip far to the right in the Top Bar: the case that used to read as a sideways ribbon.
const S = { left: 28, top: 84, width: 545, height: 746 };
const T = { left: 1540, top: 14, width: 80, height: 36 };

describe("genie warp", () => {
  it("starts as the pane and ends as the chip", () => {
    const start = genieRows(S, T, 0);
    expect(start[0]).toMatchObject({ left: S.left, top: S.top, width: S.width });
    const end = genieRows(S, T, 1);
    expect(end[0].left).toBeCloseTo(T.left, 5);
    expect(end[0].top).toBeCloseTo(T.top, 5);
    expect(end[0].width).toBeCloseTo(T.width, 5);
    const last = end.at(-1)!;
    // Every row reaches a hair past its neighbour (no seams), so the last one may overhang by ~1.5 px.
    expect(last.top + last.height).toBeLessThanOrEqual(T.top + T.height + 1.5);
  });

  it("rises into the bar before it slides along it", () => {
    const top = genieRows(S, T, 0.35)[0];
    const rise = (S.top - top.top) / (S.top - T.top);
    const centre = top.left + top.width / 2;
    const slide = (centre - (S.left + S.width / 2)) / (T.left + T.width / 2 - (S.left + S.width / 2));
    expect(rise).toBeGreaterThan(0.6);
    expect(slide).toBeLessThan(rise);
  });

  it("the top of the pane leaves before the bottom", () => {
    const rows = genieRows(S, T, 0.3);
    const moved = (i: number) => S.top + rows[i].from * S.height - rows[i].top;
    expect(moved(0)).toBeGreaterThan(moved(rows.length - 1));
  });

  it("leaves no gap between neighbouring rows", () => {
    for (const p of [0.1, 0.4, 0.7, 0.95]) {
      const rows = genieRows(S, T, p);
      for (let i = 0; i < rows.length - 1; i++) {
        expect(rows[i].top + rows[i].height).toBeGreaterThanOrEqual(rows[i + 1].top);
      }
    }
  });

  it("covers the source picture exactly once", () => {
    const rows = genieRows(S, T, 0.5, 10);
    expect(rows[0].from).toBe(0);
    expect(rows.reduce((sum, r) => sum + r.span, 0)).toBeCloseTo(1, 10);
  });

  it("minimize starts moving at once and restore mirrors it", () => {
    expect(genieProgress(0, "into")).toBe(0);
    expect(genieProgress(0.1, "into")).toBeGreaterThan(0.015);
    expect(genieProgress(1, "into")).toBeCloseTo(1, 10);
    expect(genieProgress(0, "out")).toBeCloseTo(1, 10);
    expect(genieProgress(1, "out")).toBeCloseTo(0, 10);
  });

  it("hands the last stretch to the chip: the picture fades out as the chip fades in", () => {
    expect(genieAlpha(0.5)).toBe(1);
    expect(genieAlpha(1)).toBe(0);
    expect(genieChipAlpha(0.5)).toBe(0);
    expect(genieChipAlpha(1)).toBe(1);
    expect(genieChipAlpha(0.9)).toBeGreaterThan(0);
    expect(genieAlpha(0.9)).toBeLessThan(1);
  });

  it("never yields NaN for a zero-size chip or pane", () => {
    const zero = { left: 10, top: 10, width: 0, height: 0 };
    for (const r of genieRows(zero, zero, 0.5, 8)) {
      for (const v of [r.left, r.top, r.width, r.height]) expect(Number.isFinite(v)).toBe(true);
    }
  });
});
