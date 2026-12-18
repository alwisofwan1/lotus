import { afterEach, describe, expect, it } from "vitest";
import { runGenie, runGenieFade } from "../canvas-genie";

// The geometry is covered in services/motion/arc-flight.test.ts; this covers the run: layer, clock, clean-up.
const S = { left: 800, top: 100, width: 740, height: 700 };
const T = { left: 1350, top: 12, width: 74, height: 26 };

const bitmap = () => {
  const c = document.createElement("canvas");
  c.width = 74;
  c.height = 70;
  return c;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("runGenie", () => {
  it("reports progress from the pane to the chip, then removes its layer", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const seen: number[] = [];
    const run = runGenie({ host, S, T, bitmap: bitmap(), direction: "into", ms: 48, onProgress: (p) => seen.push(p) });
    await Promise.resolve();
    expect(host.querySelector(".canvas-genie-layer canvas")).not.toBeNull();
    await run;
    expect(seen.at(-1)).toBeCloseTo(1, 5);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(host.querySelector(".canvas-genie-layer")).toBeNull();
  });

  it("restore runs the other way, from the chip back to the pane", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const seen: number[] = [];
    await runGenie({ host, S, T, bitmap: bitmap(), direction: "out", ms: 48, onProgress: (p) => seen.push(p) });
    expect(seen[0]).toBeGreaterThan(0.9);
    expect(seen.at(-1)).toBeCloseTo(0, 5);
  });

  it("sizes its canvas in CSS explicitly (a canvas with only inset: 0 is 2x on Retina)", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const run = runGenie({ host, S, T, bitmap: bitmap(), direction: "into", ms: 16 });
    await Promise.resolve();
    const canvas = host.querySelector<HTMLCanvasElement>(".canvas-genie-canvas")!;
    expect(canvas.style.width).toBe(`${window.innerWidth}px`);
    expect(canvas.style.height).toBe(`${window.innerHeight}px`);
    await run;
  });
});

describe("runGenieFade", () => {
  it("shows the picture in place and cleans up", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    await runGenieFade({ host, S, bitmap: bitmap(), to: 0, ms: 10 });
    expect(host.querySelector(".canvas-genie-layer")).toBeNull();
  });
});
