import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasSpaceFocusStore } from "../canvas-space-focus-store";

afterEach(() => canvasSpaceFocusStore.reset());

describe("canvasSpaceFocusStore", () => {
  it("enter records the canvas, the Space and the board camera", () => {
    canvasSpaceFocusStore.enter("c1", "a", { x: 1, y: 2, zoom: 0.5 });
    expect(canvasSpaceFocusStore.get()).toEqual({ canvasKey: "c1", frameId: "a", returnViewport: { x: 1, y: 2, zoom: 0.5 } });
    expect(canvasSpaceFocusStore.isActive()).toBe(true);
  });

  it("follow moves the focus to another Space and keeps the way back", () => {
    canvasSpaceFocusStore.enter("c1", "a", { x: 1, y: 2, zoom: 0.5 });
    canvasSpaceFocusStore.follow("b");
    expect(canvasSpaceFocusStore.get()).toEqual({ canvasKey: "c1", frameId: "b", returnViewport: { x: 1, y: 2, zoom: 0.5 } });
  });

  it("follow does nothing while not focused", () => {
    canvasSpaceFocusStore.follow("b");
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });

  it("clear notifies once and is then a no-op", () => {
    const listener = vi.fn();
    const off = canvasSpaceFocusStore.subscribe(listener);
    canvasSpaceFocusStore.enter("c1", "a", null);
    canvasSpaceFocusStore.clear();
    canvasSpaceFocusStore.clear();
    off();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(canvasSpaceFocusStore.get().frameId).toBeNull();
  });

  it("request reaches every handler until it unsubscribes", () => {
    const handler = vi.fn();
    const off = canvasSpaceFocusStore.onRequest(handler);
    canvasSpaceFocusStore.request("a");
    off();
    canvasSpaceFocusStore.request("b");
    expect(handler).toHaveBeenCalledExactlyOnceWith("a");
  });
});

describe("canvasSpaceFocusStore.exit", () => {
  it("hands leaving to the mounted canvas", () => {
    const handler = vi.fn();
    const off = canvasSpaceFocusStore.onExit(handler);
    canvasSpaceFocusStore.enter("c1", "a", null);
    expect(canvasSpaceFocusStore.exit()).toBe(true);
    off();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does nothing while not focused", () => {
    const handler = vi.fn();
    const off = canvasSpaceFocusStore.onExit(handler);
    expect(canvasSpaceFocusStore.exit()).toBe(false);
    off();
    expect(handler).not.toHaveBeenCalled();
  });

  it("with no canvas mounted it still clears the state", () => {
    canvasSpaceFocusStore.enter("c1", "a", null);
    expect(canvasSpaceFocusStore.exit()).toBe(false);
    expect(canvasSpaceFocusStore.isActive()).toBe(false);
  });
});
