import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { PAD, pngScale, pngSize, sceneOf, type Measure } from "../board-export";
import { onLightPaper } from "../board-export-ink";
import { pieceSvg, sceneSvg } from "../board-export-paint";
import { rangeHolds } from "../board-export-text";
import { pictureName } from "../../../hooks/useBoardExport";

const line = (text: string) => ({ text, x: 10, y: 20, px: 16, family: '"Nunito", sans-serif', weight: 400, colour: "#f1f3f5" });
const measure: Measure = {
  label: (node) => [line(String(node.data.text))],
  tag: (text) => ({ w: 60, h: 20, line: line(text) }),
};
const shape = (id: string, x: number, y: number, w: number, h: number, data: object = {}): Node => ({ id, type: "shape", position: { x, y }, width: w, height: h, data: { shape: "rectangle", ...data } });

describe("a picture of the Board", () => {
  it("holds the shapes with room around them, and the arrows only between two of them", () => {
    const nodes = [shape("a", 0, 0, 100, 60, { text: "Start" }), shape("b", 300, 0, 100, 60)];
    const edges = [{ id: "in", source: "a", target: "b", label: "yes", markerEnd: { type: "arrowclosed" } }, { id: "out", source: "a", target: "gone" }] as Edge[];
    const scene = sceneOf(nodes, edges, measure)!;
    expect(scene.box).toEqual({ x: -PAD, y: -PAD, w: 400 + 2 * PAD, h: 60 + 2 * PAD });
    expect(scene.pieces.map((it) => it.id)).toEqual(["in", "a", "b"]);
    // The line, its head, and the ground of its word.
    expect(scene.pieces[0].strokes).toHaveLength(3);
    expect(scene.pieces[0].lines[0].text).toBe("yes");
    expect(scene.pieces[1].lines[0].text).toBe("Start");
  });

  it("makes room for a turned shape", () => {
    const { box } = sceneOf([shape("a", 0, 0, 200, 100, { angle: 90 })], [], measure)!;
    expect([box.w, box.h]).toEqual([100 + 2 * PAD, 200 + 2 * PAD]);
  });

  it("has nothing to show for an empty Board", () => expect(sceneOf([], [], measure)).toBeNull());

  it("takes less than was asked for when a picture gets too large", () => {
    expect(pngSize({ w: 400, h: 300 }, 2)).toEqual([800, 600]);
    expect(pngScale({ w: 9000, h: 200 }, 3)).toBeLessThan(3);
    const [w, h] = pngSize({ w: 9000, h: 6000 }, 3);
    expect(w * h).toBeLessThan(81_000_000);
  });

  it("writes text and names so that they cannot become SVG", () => {
    const scene = sceneOf([shape("a", 0, 0, 100, 60, { text: '</text><script>alert("x")</script>' })], [], measure)!;
    const svg = sceneSvg(scene, "dark", "", new Map());
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
    expect(doc.querySelector("script")).toBeNull();
    expect(doc.querySelector("text")?.textContent).toBe('</text><script>alert("x")</script>');
  });

  it("has paper only when one was picked, and dark ink on light and clear", () => {
    const scene = sceneOf([shape("a", 0, 0, 100, 60)], [], measure)!;
    expect(sceneSvg(scene, "dark", "", new Map())).toContain('fill="#17161b"');
    expect(sceneSvg(scene, "none", "", new Map())).not.toContain("<rect");
    expect(pieceSvg(scene.pieces[0], "dark", null)).toContain("#f1f3f5");
    expect(pieceSvg(scene.pieces[0], "none", null)).not.toContain("#f1f3f5");
  });

  it("can be clear with the light lines of the Board, for a dark place", () => {
    const svg = sceneSvg(sceneOf([shape("a", 0, 0, 100, 60)], [], measure)!, "pale", "", new Map());
    expect(svg).not.toContain("<rect");
    expect(svg).toContain("#f1f3f5");
  });
});

describe("ink for light paper", () => {
  const light = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) / 3;
  it("swaps light and dark, and keeps a hue", () => {
    expect(light(onLightPaper("#f1f3f5"))).toBeLessThan(60);
    expect(light(onLightPaper("#1a1a1a"))).toBeGreaterThan(200);
    const red = onLightPaper("#ff8787");
    expect(parseInt(red.slice(1, 3), 16)).toBeGreaterThan(parseInt(red.slice(3, 5), 16) + 60);
  });
  it("keeps what is see-through, and what it cannot read", () => {
    expect(onLightPaper("rgba(241, 243, 245, 0.1)")).toMatch(/, 0\.1\)$/);
    expect(onLightPaper("var(--x)")).toBe("var(--x)");
  });
});

it("takes only the font files that hold a letter of the picture", () => {
  const letters = new Set([..."Aé"].map((c) => c.codePointAt(0)!));
  expect(rangeHolds("", letters)).toBe(true);
  expect(rangeHolds("U+0000-00FF, U+0131", letters)).toBe(true);
  expect(rangeHolds("U+0400-045F", letters)).toBe(false);
  expect(rangeHolds("U+00??", letters)).toBe(true);
});

it("names a picture after what is in it", () => {
  const page = shape("p", 0, 0, 340, 520, { shape: "page", areaLabel: "Login form" });
  const [a, b] = [shape("a", 0, 0, 10, 10, { shapeGroups: ["g"] }), shape("b", 0, 0, 10, 10, { shapeGroups: ["g"] })];
  const turns = [{ ids: ["a", "b"], drawing: { title: "Sign in flow" } }];
  expect(pictureName([page], turns)).toEqual({ name: "Login form", file: "Login form" });
  expect(pictureName([a, b], turns)).toEqual({ name: "Sign in flow", file: "Sign in flow" });
  expect(pictureName([a, b], [])).toEqual({ name: "Drawing", file: "Drawing" });
  expect(pictureName([a, b, page], turns)).toEqual({ name: "2 drawings", file: "Board" });
});
