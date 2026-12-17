import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import { nodeFocusLayout, spaceMaximizeLayout } from "../canvas-space-maximize";
import { FRAME_LABEL_INSET } from "../canvas-frame-geometry";

const frame = (id: string, x = 0, y = 0): Node => ({ id, type: "frame", position: { x, y }, width: 900, height: 600, data: { title: id } });
const term = (id: string, frameId: string | undefined, x: number, y: number, w = 400, h = 300): Node => ({
  id,
  type: "terminal",
  position: { x, y },
  width: w,
  height: h,
  data: frameId ? { frameId } : {},
});

const fit = { width: 1400, height: 800 };
const board = () => [
  frame("s1", 100, 50),
  term("a", "s1", 100, 94),
  term("b", "s1", 520, 94, 380, 250),
  term("c", "s1", 100, 410, 420, 200),
  frame("s2", 3000, 50),
  term("x", "s2", 3000, 94),
];

describe("spaceMaximizeLayout", () => {
  it("the hero fills the Space area under the label band, anchored at the Frame", () => {
    const layout = spaceMaximizeLayout(board(), "b", fit)!;
    expect(layout.boxes.get("b")).toEqual({ x: 100, y: 50 + FRAME_LABEL_INSET, width: 1400, height: 800 - FRAME_LABEL_INSET });
    expect(layout.boxes.get("s1")).toEqual({ x: 100, y: 50, width: 1400, height: 800 });
    // The camera frames the Space only, never the panes that stepped aside.
    expect(layout.bounds).toEqual({ minX: 100, minY: 50, width: 1400, height: 800 });
  });

  it("the other panes step aside off the Space, keeping their own size", () => {
    const layout = spaceMaximizeLayout(board(), "b", fit)!;
    const a = layout.boxes.get("a")!;
    const c = layout.boxes.get("c")!;
    expect([a.width, a.height]).toEqual([400, 300]);
    expect([c.width, c.height]).toEqual([420, 200]);
    // Past the Space's right edge by at least one Space width: off-camera.
    expect(a.x).toBeGreaterThanOrEqual(100 + 1400 + 1400);
    expect(c.x).toBe(a.x);
    // Stacked in reading order, no overlap.
    expect(c.y).toBeGreaterThan(a.y + a.height - 1);
  });

  it("never touches another Space", () => {
    const layout = spaceMaximizeLayout(board(), "b", fit)!;
    expect(layout.boxes.has("s2")).toBe(false);
    expect(layout.boxes.has("x")).toBe(false);
  });

  it("is null for a loose node or an unknown id", () => {
    expect(spaceMaximizeLayout([...board(), term("loose", undefined, 0, 2000)], "loose", fit)).toBeNull();
    expect(spaceMaximizeLayout(board(), "nope", fit)).toBeNull();
  });
});

describe("nodeFocusLayout", () => {
  it("maximizes when the hero is in the Space in Focus", () => {
    const layout = nodeFocusLayout(board(), "a", fit, "s1");
    expect(layout.bounds).toBeDefined();
    expect(layout.boxes.get("a")?.width).toBe(1400);
  });

  it("keeps hero + rail when no Space is in Focus, or the hero is in another Space", () => {
    for (const spaceFrameId of [null, "s2"]) {
      const layout = nodeFocusLayout(board(), "a", fit, spaceFrameId);
      expect(layout.bounds).toBeUndefined();
      // The rail layout gives the hero less than the full width.
      expect(layout.boxes.get("a")!.width).toBeLessThan(1400);
    }
  });
});
