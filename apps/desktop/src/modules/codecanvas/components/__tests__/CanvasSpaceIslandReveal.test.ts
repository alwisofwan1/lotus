import { describe, expect, it } from "vitest";
import { keepsIsland } from "../CanvasSpaceIslandReveal";

describe("keepsIsland", () => {
  const bar = { left: 400, top: 800, right: 960, bottom: 846 };
  it("keeps the island while the pointer is on it or just around it", () => {
    expect(keepsIsland({ x: 600, y: 820 }, bar)).toBe(true);
    expect(keepsIsland({ x: 380, y: 780 }, bar)).toBe(true);
  });
  it("lets it go once the pointer is well away", () => {
    expect(keepsIsland({ x: 600, y: 700 }, bar)).toBe(false);
    expect(keepsIsland({ x: 100, y: 830 }, bar)).toBe(false);
  });
});
