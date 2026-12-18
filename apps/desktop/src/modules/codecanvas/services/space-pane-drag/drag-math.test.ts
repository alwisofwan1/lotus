import { describe, expect, it } from "vitest";
import { cardSize, chipness, easeShare, GHOST_CHIP, insertIndexAt } from "./drag-math";

const box = (left: number, top: number, width = 100, height = 100) => ({ left, top, width, height });

describe("cardSize", () => {
  it("lifts a pane to half its size", () => {
    expect(cardSize({ width: 600, height: 400 })).toEqual({ width: 300, height: 200 });
  });
  it("never makes a card wider than 440 px", () => {
    expect(cardSize({ width: 1600, height: 800 }).width).toBeCloseTo(440);
    expect(cardSize({ width: 1600, height: 800 }).height).toBeCloseTo(220);
  });
});

describe("chipness", () => {
  const full = { width: 600, height: 400 };
  it("is 0 for a card and 1 for a chip", () => {
    expect(chipness(300, full)).toBe(0);
    expect(chipness(GHOST_CHIP.width, full)).toBe(1);
  });
  it("is clamped outside that range", () => {
    expect(chipness(600, full)).toBe(0);
    expect(chipness(10, full)).toBe(1);
  });
});

describe("easeShare", () => {
  it("is k for one 60 Hz frame and grows with a longer frame", () => {
    expect(easeShare(0.25, 16.7)).toBeCloseTo(0.25);
    expect(easeShare(0.25, 33.4)).toBeCloseTo(1 - 0.75 * 0.75);
    expect(easeShare(0.25, 0)).toBe(0);
  });
});

describe("insertIndexAt", () => {
  const row = [box(0, 0), box(120, 0), box(240, 0)];
  it("goes before the pane under the pointer on its left half, after it on its right half", () => {
    expect(insertIndexAt({ x: 130, y: 50 }, row)).toBe(1);
    expect(insertIndexAt({ x: 210, y: 50 }, row)).toBe(2);
    expect(insertIndexAt({ x: 10, y: 50 }, row)).toBe(0);
  });
  it("uses reading order off the panes", () => {
    expect(insertIndexAt({ x: 115, y: 50 }, row)).toBe(1);
    expect(insertIndexAt({ x: 500, y: 50 }, row)).toBe(3);
    const grid = [box(0, 0), box(120, 0), box(0, 120), box(120, 120)];
    expect(insertIndexAt({ x: 60, y: 300 }, grid)).toBe(4);
    expect(insertIndexAt({ x: 60, y: 110 }, grid)).toBe(2);
  });
  it("is 0 with no other pane", () => {
    expect(insertIndexAt({ x: 5, y: 5 }, [])).toBe(0);
  });
});
