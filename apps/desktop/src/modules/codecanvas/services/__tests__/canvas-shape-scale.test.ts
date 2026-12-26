import { describe, expect, it } from "vitest";
import type { CanvasShapeStyle } from "../../types/canvas";
import { shapeNode } from "../canvas-node-factory";
import { anchorOf, scaleFor, scaleShapes } from "../canvas-shape-scale";

const box = { x: 0, y: 0, w: 200, h: 100 };
const rect = shapeNode({ id: "r", shape: "rectangle", position: { x: 100, y: 50 }, size: { w: 100, h: 50 } });
const text = (style: CanvasShapeStyle = {}) => shapeNode({ id: "t", shape: "text", text: "Hi", position: { x: 0, y: 0 }, size: { w: 60, h: 36 }, style });

describe("group resize", () => {
  it("scales places and sizes from the corner that stays", () => {
    const { changes, styles } = scaleShapes([rect], anchorOf(box, "se"), 2);
    expect(changes).toEqual([
      { id: "r", type: "position", position: { x: 200, y: 100 } },
      { id: "r", type: "dimensions", dimensions: { width: 200, height: 100 }, setAttributes: true },
    ]);
    expect(styles.size).toBe(0);
    expect(scaleShapes([rect], anchorOf(box, "nw"), 2).changes[0]).toMatchObject({ position: { x: 0, y: 0 } });
  });

  it("scales the words of a text and keeps the space around them", () => {
    const { changes, styles } = scaleShapes([text({ fontScale: 1.5, strokeColor: "#fff" })], { x: 0, y: 0 }, 2);
    expect(changes).toMatchObject([{ position: { x: 10, y: 8 } }, { dimensions: { width: 100, height: 56 } }]);
    expect(styles.get("t")).toEqual({ fontScale: 3, strokeColor: "#fff" });
  });

  it("reads the scale from the drag, for each corner", () => {
    expect(scaleFor([rect], box, "se", { x: 200, y: 100 })).toBe(2);
    expect(scaleFor([rect], box, "nw", { x: -200, y: -100 })).toBe(2);
    expect(scaleFor([rect], box, "ne", { x: -100, y: 50 })).toBe(0.5);
  });

  it("stops before a group vanishes or turns over, and at the text limits", () => {
    expect(scaleFor([rect], box, "se", { x: -900, y: -900 })).toBeCloseTo(24 / 200);
    expect(scaleFor([text({ fontScale: 0.4 })], box, "se", { x: -900, y: -900 })).toBeCloseTo(0.5);
    expect(scaleFor([text({ fontScale: 10 })], box, "se", { x: 9000, y: 9000 })).toBe(2);
  });
});
