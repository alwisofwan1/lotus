import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import { buildDrawApplication } from "../../agent-draw/canvas-draw-runtime";
import { readShape, resolveArrows, shapeLine, shapeOfNode, shapesOfNodes, shapesToOps, type BoardShape } from "../board-shapes";

const measure = (line: string, px: number) => line.length * px * 0.5;
const shape = (raw: Record<string, unknown>) => readShape(raw)!;
const draw = (shapes: BoardShape[]) => {
  let n = 0;
  const app = buildDrawApplication({ mode: "ops", ops: shapesToOps(shapes, measure), draft: true }, { anchor: { x: 0, y: 0 }, existingShapeIds: new Set(), makeId: () => `id${++n}`, measure: () => 0 });
  if ("error" in app) throw new Error(app.error);
  return app;
};

describe("readShape", () => {
  it("refuses what cannot be drawn", () => {
    for (const raw of [null, [], "x", { k: "image", x: 0, y: 0 }, { k: "rect", x: 0, y: 0 }, { k: "rect", x: 0, y: 0, w: -4, h: 3 }, { k: "text", x: 0, y: 0, text: " " }, { k: "line", x: 1, y: 1, x2: 1, y2: 1 }]) {
      expect(readShape(raw)).toBeNull();
    }
  });

  it("drops an unknown colour and keeps the shape", () => {
    expect(shape({ k: "rect", x: 0, y: 0, w: 10, h: 10, color: "url(x)" })).not.toHaveProperty("color");
  });
});

describe("shapesToOps", () => {
  it("draws every kind, with nothing refused by the canvas planner", () => {
    const app = draw([
      shape({ k: "rect", x: 0, y: 0, w: 300, h: 300 }), shape({ k: "ellipse", x: 10, y: 10, w: 20, h: 20, fill: "soft" }), shape({ k: "diamond", x: 40, y: 10, w: 20, h: 20 }),
      shape({ k: "text", x: 30, y: 40, text: "Name" }), shape({ k: "line", x: 0, y: 44, x2: 300, y2: 44 }), shape({ k: "arrow", x: 100, y: 100, x2: 20, y2: 60 }),
    ]);
    expect(app.receipt.rejected).toEqual([]);
    expect(app.nodes).toHaveLength(6);
  });

  it("keeps a low button's label readable: its own text on top, dark on a solid button", () => {
    const { nodes } = draw([shape({ k: "rect", x: 0, y: 0, w: 200, h: 38, fill: "solid", text: "Save" })]);
    expect(nodes.map((n) => n.data.shape)).toEqual(["rectangle", "text"]);
    expect(nodes[0].data.text).toBeUndefined();
    expect(nodes[1].data).toMatchObject({ text: "Save", style: { strokeColor: "#1a1a1a" } });
  });

  it("keeps the label inside a box high enough for it, so it moves with the box", () => {
    const { nodes } = draw([shape({ k: "rect", x: 0, y: 0, w: 140, h: 64, text: "Cart" })]);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].data.text).toBe("Cart");
  });

  it("joins boxes with a real wire, also when the arrow comes before its boxes", () => {
    const app = draw([shape({ k: "arrow", from: "a", to: "b", text: "ok" }), shape({ k: "rect", id: "a", x: 0, y: 0, w: 140, h: 64, text: "A" }), shape({ k: "rect", id: "b", x: 300, y: 0, w: 140, h: 38, text: "B" })]);
    expect(app.edges).toHaveLength(1);
    expect(app.edges[0]).toMatchObject({ source: app.nodes[0].id, target: app.nodes[1].id });
  });

  it("leaves out an arrow to a box that was never drawn", () => {
    const app = draw([shape({ k: "rect", id: "a", x: 0, y: 0, w: 140, h: 64 }), shape({ k: "arrow", from: "a", to: "gone" })]);
    expect(app.edges).toHaveLength(0);
    expect(app.receipt.rejected).toEqual([]);
  });
});

describe("what the agent reads back", () => {
  it("keeps the length of a tiny stroke and of a flat one", () => {
    const wrote = [shape({ k: "line", x: 752, y: 240, x2: 758, y2: 246 }), shape({ k: "line", x: 0, y: 44, x2: 300, y2: 44 })];
    const read = draw(wrote).nodes.map((n) => shapeOfNode(n, { x: 0, y: 0 })!);
    expect(read).toMatchObject([{ x: 752, y: 240, w: 6, h: 6 }, { x: 0, y: 44, w: 300, h: 0 }]);
  });

  it("is what it wrote", () => {
    const wrote = [
      shape({ k: "rect", x: 20, y: 30, w: 140, h: 64, text: "Cart" }), shape({ k: "text", x: 30, y: 40, text: "Name", size: 18 }),
      shape({ k: "arrow", x: 100, y: 100, x2: 20, y2: 60, color: "green" }), shape({ k: "rect", x: 0, y: 0, w: 36, h: 20, fill: "solid" }),
    ];
    const read = draw(wrote).nodes.map((n) => shapeOfNode(n, { x: 0, y: 0 })!);
    expect(read[0]).toMatchObject({ k: "rect", x: 20, y: 30, w: 140, h: 64, text: "Cart" });
    expect(read[1]).toMatchObject({ k: "text", x: 30, y: 40, text: "Name", size: 18 });
    expect(JSON.parse(shapeLine(read[2]))).toEqual({ k: "arrow", x: 100, y: 100, x2: 20, y2: 60, color: "green" });
    expect(read[3]).toMatchObject({ fill: "solid" });
  });

  it("keeps the wires", () => {
    const app = draw([shape({ k: "rect", id: "a", x: 0, y: 0, w: 140, h: 64 }), shape({ k: "rect", id: "b", x: 300, y: 0, w: 140, h: 64 }), shape({ k: "arrow", from: "a", to: "b", text: "ok" })]);
    const [a, b, wire] = shapesOfNodes(app.nodes, app.edges, { x: 0, y: 0 });
    expect(JSON.parse(shapeLine(wire))).toEqual({ k: "arrow", from: a.id, to: b.id, text: "ok" });
    expect(resolveArrows([a, b, wire])[2]).toMatchObject({ x: 140, y: 32, w: 160, h: 0 });
  });

  it("skips a window", () => {
    expect(shapeOfNode({ id: "t", type: "terminal", position: { x: 0, y: 0 }, data: {} } as Node, { x: 0, y: 0 })).toBeNull();
  });
});
