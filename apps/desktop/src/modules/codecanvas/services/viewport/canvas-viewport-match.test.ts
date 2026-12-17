import { describe, expect, it } from "vitest";
import { viewportsMatch } from "./canvas-viewport-match";

describe("viewportsMatch", () => {
  it("treats sub-pixel pan and a tiny zoom drift as the same camera", () => {
    expect(viewportsMatch({ x: 10, y: 20, zoom: 1 }, { x: 10.3, y: 19.8, zoom: 1.0004 })).toBe(true);
  });
  it("sees a real pan or zoom", () => {
    expect(viewportsMatch({ x: 10, y: 20, zoom: 1 }, { x: 12, y: 20, zoom: 1 })).toBe(false);
    expect(viewportsMatch({ x: 10, y: 20, zoom: 1 }, { x: 10, y: 20, zoom: 0.42 })).toBe(false);
  });
});
