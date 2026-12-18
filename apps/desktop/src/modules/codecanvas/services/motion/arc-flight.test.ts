import { describe, expect, it } from "vitest";
import { arcAlpha, arcChipAlpha, arcControl, arcPose, arcProgress, cubicBezier } from "./arc-flight";

// A pane low on the left, a chip far to the right in the Top Bar.
const S = { left: 28, top: 84, width: 545, height: 746 };
const T = { left: 1540, top: 14, width: 62, height: 34 };
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.01);

describe("arc flight", () => {
  it("starts on the pane and ends on the chip", () => {
    const a = arcPose(S, T, 0);
    close(a.left, S.left);
    close(a.top, S.top);
    close(a.width, S.width);
    close(a.radius, 14);
    const b = arcPose(S, T, 1);
    close(b.left, T.left);
    close(b.top, T.top);
    close(b.width, T.width);
    close(b.height, T.height);
    close(b.radius, 8);
  });

  it("dips below both ends before it rises into the bar", () => {
    const c = arcControl(S, T);
    expect(c.y).toBeGreaterThan(S.top + S.height / 2);
    // Early in the run the centre is lower than where it started.
    const early = arcPose(S, T, 0.08);
    expect(early.top + early.height / 2).toBeGreaterThan(S.top + S.height / 2);
  });

  it("shrinks ahead of the travel", () => {
    const pose = arcPose(S, T, 0.3);
    const sizeDone = (S.width - pose.width) / (S.width - T.width);
    const travelDone = (pose.left + pose.width / 2 - (S.left + S.width / 2)) / (T.left + T.width / 2 - (S.left + S.width / 2));
    expect(sizeDone).toBeGreaterThan(0.9);
    expect(sizeDone).toBeGreaterThan(travelDone);
  });

  it("restore runs the same curve back", () => {
    expect(arcProgress(0, "out")).toBe(1);
    expect(arcProgress(1, "out")).toBe(0);
    expect(arcProgress(0.5, "into")).toBe(0.5);
  });

  it("hands the last stretch over to the chip", () => {
    expect(arcAlpha(0)).toBe(1);
    expect(arcAlpha(0.8)).toBe(1);
    expect(arcAlpha(1)).toBe(0);
    expect(arcChipAlpha(0.5)).toBe(0);
    expect(arcChipAlpha(1)).toBe(1);
  });

  it("cubicBezier matches its end points and a linear curve", () => {
    const ease = cubicBezier(0.3, 0, 0.2, 1);
    close(ease(0), 0);
    close(ease(1), 1);
    const linear = cubicBezier(1 / 3, 1 / 3, 2 / 3, 2 / 3);
    close(linear(0.42), 0.42);
  });
});
