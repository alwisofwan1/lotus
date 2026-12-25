import { describe, expect, it } from "vitest";

import { placePage, type PageRoom } from "../page-room";

const box = (x: number, y: number, width: number, height: number) => {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON() {} }) as DOMRect;
  return el;
};
const room = (scale: number, visible: PageRoom["visible"] = (at) => at): PageRoom => ({ scale: () => scale, visible, watch: () => () => {} });
const auto = { mode: "auto" as const, rotated: false, zoom: 1.25 };
const phone = { mode: "mobile" as const, rotated: false, zoom: 1 };

describe("where a page goes", () => {
  it("fills its box in Chat and Code, with the human's own zoom", () => {
    expect(placePage(box(600, 40, 600, 500), auto, null)).toEqual({ bounds: { x: 600, y: 40, width: 600, height: 500 }, zoom: 1.25, frame: null });
    expect(placePage(box(-20, 40, 60, 500), auto, null)?.bounds).toEqual({ x: 0, y: 40, width: 120, height: 500 });
  });

  it("gets smaller with the board, and lays out as before", () => {
    // 600 x 500 as laid out, on a board at half size: 600 CSS px wide still.
    const at = placePage(box(100, 40, 300, 250), { ...auto, zoom: 1 }, room(0.5))!;
    expect(at).toEqual({ bounds: { x: 100, y: 40, width: 300, height: 250 }, zoom: 0.5, frame: null });
    expect(at.bounds.width / at.zoom).toBe(600);
  });

  it("keeps the same device frame at every scale of the board", () => {
    const full = placePage(box(0, 0, 600, 700), phone, room(1))!;
    const half = placePage(box(0, 0, 300, 350), phone, room(0.5))!;
    expect(half.frame).toEqual(full.frame);
    expect(half.bounds.width).toBeCloseTo(full.bounds.width / 2);
    expect(half.zoom).toBeCloseTo(full.zoom / 2);
  });

  it("is nowhere when no part of its box is in view", () => {
    expect(placePage(box(0, 0, 600, 700), auto, room(1, () => null))).toBeNull();
  });
});
