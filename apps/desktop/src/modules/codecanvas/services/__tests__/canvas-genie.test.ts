import { describe, expect, it } from "vitest";
import { cloneForGenie, genieFrame, genieStripCount } from "../canvas-genie";

const S = { left: 100, top: 300, width: 800, height: 480 };
const T = { left: 600, top: 10, width: 74, height: 26 };
const translate = (t: string) => t.match(/translate\(([-\d.]+)px,([-\d.]+)px\) scale\(([-\d.]+),([-\d.]+)\)/)!.slice(1).map(Number);

describe("genieFrame", () => {
  it("at 0 the strips tile the pane exactly", () => {
    const strips = genieFrame(S, T, 0, 48);
    expect(strips).toHaveLength(48);
    const [x0, y0, sx0] = translate(strips[0].transform);
    expect([x0, y0, sx0]).toEqual([100, 300, 1]);
    const [, yLast] = translate(strips[47].transform);
    expect(yLast).toBeCloseTo(300 + (47 * 480) / 48, 5);
    expect(strips.every((s) => s.opacity === 1)).toBe(true);
  });

  it("at 1 every strip sits inside the thumbnail", () => {
    for (const s of genieFrame(S, T, 1, 48)) {
      const [x, y, sx] = translate(s.transform);
      expect(x).toBeCloseTo(T.left, 5);
      expect(y).toBeGreaterThanOrEqual(T.top - 1e-6);
      expect(y).toBeLessThanOrEqual(T.top + T.height);
      expect(sx * S.width).toBeCloseTo(T.width, 5);
      expect(s.opacity).toBe(0.5);
    }
  });

  it("midway the edge nearest the Top Bar has narrowed more than the far edge (the funnel)", () => {
    const strips = genieFrame(S, T, 0.5, 48);
    const width = (i: number) => translate(strips[i].transform)[2];
    expect(width(0)).toBeLessThan(width(47));
    expect(strips[0].clipPath.startsWith("polygon(")).toBe(true);
  });
});

describe("genieStripCount", () => {
  it("keeps 48 strips for a light pane and thins out for a heavy one, never under 12", () => {
    expect(genieStripCount(40)).toBe(48);
    expect(genieStripCount(1000)).toBe(24);
    expect(genieStripCount(1_000_000)).toBe(12);
  });
});

describe("cloneForGenie", () => {
  it("copies a pane without ids, hidden state or hit testing", () => {
    const pane = document.createElement("div");
    pane.className = "react-flow__node";
    pane.dataset.id = "a";
    pane.style.opacity = "0";
    pane.innerHTML = '<div id="inner">x</div>';
    const c = cloneForGenie(pane, S);
    expect(c.dataset.id).toBeUndefined();
    expect(c.querySelector("[id]")).toBeNull();
    expect(c.style.opacity).toBe("1");
    expect(c.style.pointerEvents).toBe("none");
    expect(c.style.width).toBe("800px");
    expect(c.classList.contains("canvas-genie-clone")).toBe(true);
  });
});
