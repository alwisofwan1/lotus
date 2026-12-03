import { describe, expect, it } from "vitest";
import { deviceSize, stepZoom, viewportFrame, zoomLabel, applyViewChange, viewportCssSize } from "../browser-viewport";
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

describe("applyViewChange", () => {
  const auto = { mode: "auto" as const, rotated: false, zoom: 1.25 };
  it("starts a new device size upright and keeps the zoom for Auto", () => {
    expect(applyViewChange(auto, { mode: "mobile" })).toEqual({ mode: "mobile", rotated: false, zoom: 1.25 });
    expect(applyViewChange({ ...auto, mode: "tablet", rotated: true }, { mode: "mobile" })).toMatchObject({ rotated: false });
  });
  it("turns the current device, keeps a turn on the same size, and never turns Auto", () => {
    const tablet = { ...auto, mode: "tablet" as const };
    expect(applyViewChange(tablet, { rotated: true })).toMatchObject({ mode: "tablet", rotated: true });
    expect(applyViewChange({ ...tablet, rotated: true }, { mode: "tablet" })).toMatchObject({ rotated: true });
    expect(applyViewChange(auto, { rotated: true })).toMatchObject({ rotated: false });
  });
  it("leaves out what was not asked", () => {
    expect(applyViewChange(auto, { zoom: 0.5, mode: null })).toEqual({ mode: "auto", rotated: false, zoom: 0.5 });
  });
});

describe("viewportCssSize", () => {
  it("is the device size, turned when rotated", () => {
    expect(viewportCssSize({ mode: "mobile", rotated: true, zoom: 1 }, { width: 900, height: 700 })).toEqual({ width: 844, height: 390 });
  });
  it("is the page box over the zoom in Auto", () => {
    expect(viewportCssSize({ mode: "auto", rotated: false, zoom: 2 }, { width: 1000, height: 701 })).toEqual({ width: 500, height: 351 });
  });
});
