import { afterEach, describe, expect, it, vi } from "vitest";
import { captureFlipRects, flipDelta, flipWhenLanded, playFlip } from "./space-flip";

const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });

/** A React Flow node wrapper with an inner element, whose on-screen rect the test controls. */
function wrapper(id: string, r: ReturnType<typeof rect>) {
  const el = document.createElement("div");
  el.className = "react-flow__node";
  el.dataset.id = id;
  const inner = document.createElement("div");
  el.appendChild(inner);
  let current = r;
  el.getBoundingClientRect = () => ({ ...current, x: current.left, y: current.top, right: current.left + current.width, bottom: current.top + current.height, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(el);
  return { el, inner, move: (next: ReturnType<typeof rect>) => (current = next) };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("flipDelta", () => {
  it("inverts a move and a resize, in the child's (zoomed) units", () => {
    expect(flipDelta(rect(100, 50, 400, 300), rect(300, 50, 200, 300), 0.5)).toEqual({ dx: -400, dy: 0, sx: 2, sy: 1 });
  });
  it("is null when nothing visible changed", () => {
    expect(flipDelta(rect(10, 10, 100, 100), rect(10.2, 10, 100.1, 100), 1)).toBeNull();
  });
  it("is null for an unrendered (zero-size) pane", () => {
    expect(flipDelta(rect(0, 0, 0, 0), rect(10, 10, 100, 100), 1)).toBeNull();
  });
});

describe("playFlip", () => {
  it("animates the inner element of every pane that moved, and leaves the rest alone", () => {
    const a = wrapper("a", rect(0, 0, 500, 400));
    const b = wrapper("b", rect(510, 0, 500, 400));
    const first = captureFlipRects(document, ["a", "b", "gone"]);
    expect([...first.keys()]).toEqual(["a", "b"]);
    a.move(rect(0, 0, 1010, 400));
    const animate = vi.fn();
    a.inner.animate = animate;
    b.inner.animate = vi.fn();
    expect(playFlip(document, first, { zoom: 1, easing: "linear", ms: 500 })).toBe(1);
    const [frames, opts] = animate.mock.calls[0];
    expect(frames[0].transform).toBe("translate(0px, 0px) scale(0.49504950495049505, 1)");
    expect(frames[1].transform).toBe("none");
    expect(opts).toEqual({ duration: 500, easing: "linear" });
    expect(b.inner.animate).not.toHaveBeenCalled();
  });

  it("with a stage: a pane that leaves it fades out in place, a pane that enters it fades in (maximize)", () => {
    const stage = rect(0, 0, 1200, 800);
    const hero = wrapper("hero", rect(0, 0, 590, 800));
    const leaving = wrapper("leaving", rect(610, 0, 590, 800));
    const first = captureFlipRects(document, ["hero", "leaving"]);
    hero.move(rect(0, 0, 1200, 800));
    leaving.move(rect(2400, 0, 590, 800));
    hero.inner.animate = vi.fn();
    leaving.inner.animate = vi.fn();
    expect(playFlip(document, first, { zoom: 1, easing: "linear", ms: 500, stage })).toBe(2);
    expect(vi.mocked(hero.inner.animate).mock.calls[0][0]).toMatchObject([{}, { transform: "none" }]);
    const [out] = vi.mocked(leaving.inner.animate).mock.calls[0] as unknown as [Keyframe[]];
    expect(out.map((f) => f.opacity)).toEqual([1, 0]);
    expect(out[1].transform).toBe(out[0].transform); // stays where it was, never flies off

    // Restore: it comes back from off-stage and fades in at its tile instead of flying in.
    const back = captureFlipRects(document, ["leaving"]);
    leaving.move(rect(610, 0, 590, 800));
    leaving.inner.animate = vi.fn();
    playFlip(document, back, { zoom: 1, easing: "linear", ms: 500, stage });
    const [inFrames, inOpts] = vi.mocked(leaving.inner.animate).mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    expect(inFrames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(inOpts.fill).toBe("backwards");
  });
});

describe("flipWhenLanded", () => {
  it("waits for the new layout to reach the DOM, then plays", async () => {
    const a = wrapper("a", rect(0, 0, 500, 400));
    a.inner.animate = vi.fn();
    const first = captureFlipRects(document, ["a"]);
    const queue: FrameRequestCallback[] = [];
    const raf = (cb: FrameRequestCallback) => queue.push(cb);
    const done = flipWhenLanded(document, first, { zoom: 1, easing: "linear", ms: 400 }, raf);
    queue.shift()!(0); // frame 1: React has not committed yet
    expect(a.inner.animate).not.toHaveBeenCalled();
    a.move(rect(0, 0, 250, 400));
    queue.shift()!(16); // frame 2: the new layout is in, invert before it is painted
    await expect(done).resolves.toBe(1);
    expect(a.inner.animate).toHaveBeenCalledTimes(1);
  });

  it("gives up quietly when the layout never changes", async () => {
    wrapper("a", rect(0, 0, 500, 400));
    const first = captureFlipRects(document, ["a"]);
    const queue: FrameRequestCallback[] = [];
    const done = flipWhenLanded(document, first, { zoom: 1, easing: "linear", ms: 400 }, (cb) => queue.push(cb));
    while (queue.length) queue.shift()!(0);
    await expect(done).resolves.toBe(0);
  });
});
