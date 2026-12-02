import { describe, expect, it } from "vitest";
import { deviceSize, stepZoom, viewportFrame, zoomLabel } from "../browser-viewport";
import { BROWSER_VIEWPORT_PRESETS } from "@/modules/codecanvas/services/browser-node-responsive";

const box = { x: 100, y: 50, width: 800, height: 700 };

describe("viewportFrame", () => {
  it("is null in Auto: the page fills the box", () => {
    expect(viewportFrame("auto", false, box)).toBeNull();
  });

  it("fits a phone inside the box, centred, scaled down", () => {
    const frame = viewportFrame("mobile", false, box)!;
    expect(frame.deviceWidth).toBe(390);
    expect(frame.deviceHeight).toBe(844);
    expect(frame.height).toBeLessThanOrEqual(700 - 12 - 30);
    expect(frame.scale).toBeLessThan(1);
    expect(frame.width / frame.scale).toBeCloseTo(390, -1);
    expect(frame.x + frame.width / 2).toBeCloseTo(box.x + box.width / 2, 0);
  });

  it("never scales a device up", () => {
    const frame = viewportFrame("mobile", false, { x: 0, y: 0, width: 3000, height: 3000 })!;
    expect(frame.scale).toBe(1);
    expect(frame.width).toBe(390);
  });

  it("rotates by swapping the sides", () => {
    expect(deviceSize("tablet", true)).toEqual({ width: 1180, height: 820 });
    expect(viewportFrame("tablet", true, box)!.deviceWidth).toBe(1180);
  });
});

describe("zoom steps", () => {
  it("moves one step at a time and stops at the ends", () => {
    expect(stepZoom(1, "in")).toBe(1.1);
    expect(stepZoom(1, "out")).toBe(0.9);
    expect(stepZoom(2, "in")).toBe(2);
    expect(stepZoom(0.5, "out")).toBe(0.5);
    expect(zoomLabel(1.25)).toBe("125%");
  });
});

describe("one table of devices", () => {
  it("Canvas reads the same presets", () => {
    expect(BROWSER_VIEWPORT_PRESETS.mobile).toEqual({ width: 390, height: 844, label: "Mobile" });
    expect(BROWSER_VIEWPORT_PRESETS.desktop.width).toBe(1440);
  });
});
