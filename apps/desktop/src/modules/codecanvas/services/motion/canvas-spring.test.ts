import { describe, expect, it } from "vitest";
import { SPACE_SPRING, simulateSpring, springEasing, springLinearEasing } from "./canvas-spring";

describe("canvas spring", () => {
  it("settles at 1 with a small overshoot", () => {
    const path = simulateSpring(SPACE_SPRING);
    expect(path.at(-1)).toBeCloseTo(1, 2);
    const peak = Math.max(...path);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThan(1.08);
  });

  it("becomes a linear() easing that starts at 0, ends at 1, and lasts about half a second", () => {
    const { easing, ms } = springLinearEasing();
    expect(easing.startsWith("linear(0, ")).toBe(true);
    expect(easing.endsWith(", 1)")).toBe(true);
    expect(easing.split(",")).toHaveLength(49);
    expect(ms).toBeGreaterThan(350);
    expect(ms).toBeLessThan(800);
  });

  it("falls back to a cubic-bezier with the same duration where linear() is unknown (jsdom)", () => {
    const value = springEasing();
    expect(value.easing).toMatch(/^cubic-bezier/);
    expect(value.ms).toBe(springLinearEasing().ms);
  });
});
