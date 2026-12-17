import type { Node } from "@xyflow/react";
import { afterEach, describe, expect, it } from "vitest";
import { canvasSpaceFocusStore } from "../canvas-space-focus-store";
import { beginSpaceMaximizeMotion } from "./space-maximize-motion";

const pane = (id: string, frameId?: string): Node =>
  ({ id, type: "terminal", position: { x: 0, y: 0 }, data: frameId ? { frameId } : {}, width: 400, height: 300 }) as Node;

function mount(ids: string[]) {
  for (const id of ids) {
    const el = document.createElement("div");
    el.className = "react-flow__node";
    el.dataset.id = id;
    el.appendChild(document.createElement("div"));
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, x: 0, y: 0, right: 400, bottom: 300, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(el);
  }
}

afterEach(() => {
  document.body.innerHTML = "";
  canvasSpaceFocusStore.reset();
});

describe("beginSpaceMaximizeMotion", () => {
  const nodes = [pane("a", "space"), pane("b", "space"), pane("loose")];

  it("takes over the motion for a pane of the Space in Focus", () => {
    mount(["a", "b"]);
    canvasSpaceFocusStore.enter("canvas", "space", null);
    expect(beginSpaceMaximizeMotion(nodes, "a", () => 1)).toBeTypeOf("function");
    expect(document.querySelector(".codecanvas-shell")).toBeNull(); // no shell in the test: the hold is a no-op
  });

  it("leaves node focus on the board to the arrange glide", () => {
    mount(["a", "b", "loose"]);
    expect(beginSpaceMaximizeMotion(nodes, "a", () => 1)).toBeNull(); // no Space in Focus
    canvasSpaceFocusStore.enter("canvas", "space", null);
    expect(beginSpaceMaximizeMotion(nodes, "loose", () => 1)).toBeNull(); // hero outside the Space
  });

  it("does not read the zoom unless it plays", () => {
    let reads = 0;
    beginSpaceMaximizeMotion(nodes, "a", () => ++reads);
    expect(reads).toBe(0);
  });
});
