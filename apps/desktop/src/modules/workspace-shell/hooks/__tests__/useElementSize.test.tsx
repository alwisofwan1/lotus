import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useElementSize } from "../useElementSize";

type Callback = (entries: Array<{ contentRect: { width: number; height: number } }>) => void;
const observers: Callback[] = [];

class SilentResizeObserver {
  constructor(callback: Callback) {
    observers.push(callback);
  }
  observe() {}
  disconnect() {}
}

function box(width: number, height: number): HTMLDivElement {
  const node = document.createElement("div");
  node.getBoundingClientRect = () => ({ width, height, x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, toJSON: () => ({}) });
  return node;
}

beforeEach(() => {
  observers.length = 0;
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
  vi.stubGlobal("ResizeObserver", SilentResizeObserver);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useElementSize", () => {
  // WebKit sends no first entry inside `content-visibility: hidden` — Code mode behind the Chat view (#359).
  it("measures the box itself when the observer stays silent", () => {
    const { result } = renderHook(() => useElementSize<HTMLDivElement>());
    act(() => result.current[0](box(1072, 756)));
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(result.current[1]).toEqual({ width: 1072, height: 756 });
  });

  it("keeps the observer's size over the seed", () => {
    const { result } = renderHook(() => useElementSize<HTMLDivElement>());
    act(() => result.current[0](box(1072, 756)));
    act(() => observers[0]?.([{ contentRect: { width: 500, height: 300 } }]));
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(result.current[1]).toEqual({ width: 500, height: 300 });
  });

  it("does not seed a box with no size", () => {
    const { result } = renderHook(() => useElementSize<HTMLDivElement>());
    act(() => result.current[0](box(0, 0)));
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(result.current[1]).toEqual({ width: 0, height: 0 });
  });
});
