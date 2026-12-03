import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RAIL_PEEK_EDGE_DWELL_MS,
  RAIL_PEEK_GRACE_MS,
  RAIL_PEEK_LEAVE_MS,
  railSlotProps,
  useRailPeek,
} from "../useRailPeek";

describe("useRailPeek", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("opens only after the pointer rests on the edge", () => {
    const { result } = renderHook(() => useRailPeek(true));
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS - 1));
    expect(result.current.state).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.state).toBe("open");
  });

  it("does not open when the pointer only crosses the edge", () => {
    const { result } = renderHook(() => useRailPeek(true));
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS - 10));
    act(() => result.current.edge.onPointerLeave());
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.state).toBeNull();
  });

  it("stays open while the pointer moves from the edge into the rail, and closes after the grace", () => {
    const { result } = renderHook(() => useRailPeek(true));
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS));
    act(() => result.current.edge.onPointerLeave());
    act(() => result.current.surface.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_GRACE_MS * 3));
    expect(result.current.state).toBe("open");

    act(() => result.current.surface.onPointerLeave());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_GRACE_MS));
    expect(result.current.state).toBe("leaving");
    act(() => vi.advanceTimersByTime(RAIL_PEEK_LEAVE_MS));
    expect(result.current.state).toBeNull();
  });

  it("stays open while a menu is open, even with the pointer away", () => {
    const { result } = renderHook(() => useRailPeek(true));
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS));
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.getBoundingClientRect = () => ({ width: 160, height: 80 }) as DOMRect;
    document.body.append(menu);
    act(() => result.current.edge.onPointerLeave());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_GRACE_MS * 4));
    expect(result.current.state).toBe("open");
    menu.remove();
    act(() => vi.advanceTimersByTime(RAIL_PEEK_GRACE_MS));
    expect(result.current.state).toBe("leaving");
  });

  it("ignores a menu nobody can see, such as one left in the inert hidden mode", () => {
    const { result } = renderHook(() => useRailPeek(true));
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS));
    const hiddenMode = document.createElement("div");
    hiddenMode.setAttribute("inert", "");
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.getBoundingClientRect = () => ({ width: 160, height: 80 }) as DOMRect;
    hiddenMode.append(menu);
    document.body.append(hiddenMode);
    act(() => result.current.edge.onPointerLeave());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_GRACE_MS));
    expect(result.current.state).toBe("leaving");
  });

  it("turns straight back when the pointer returns while it is leaving", () => {
    const { result } = renderHook(() => useRailPeek(true));
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS));
    act(() => result.current.edge.onPointerLeave());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_GRACE_MS));
    expect(result.current.state).toBe("leaving");
    act(() => result.current.edge.onPointerEnter());
    expect(result.current.state).toBe("open");
  });

  it("closes on Escape", () => {
    const { result } = renderHook(() => useRailPeek(true));
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(result.current.state).toBe("leaving");
  });

  it("is never open while disabled (the rail is docked)", () => {
    const { result, rerender } = renderHook(({ on }) => useRailPeek(on), { initialProps: { on: true } });
    act(() => result.current.edge.onPointerEnter());
    act(() => vi.advanceTimersByTime(RAIL_PEEK_EDGE_DWELL_MS));
    rerender({ on: false });
    expect(result.current.state).toBeNull();
    rerender({ on: true });
    expect(result.current.state).toBeNull();
  });
});

describe("railSlotProps", () => {
  it("keeps a hidden rail out of reach", () => {
    expect(railSlotProps(null, null)).toMatchObject({ "data-rail": "hidden", inert: true, "aria-hidden": true });
  });

  it("makes a peeking rail reachable and marks it as covering the browser", () => {
    const peek = { state: "open", surface: { onPointerEnter: () => {}, onPointerLeave: () => {} } } as never;
    const props = railSlotProps(null, peek);
    expect(props).toMatchObject({ "data-rail": "peek", "data-rail-peek": "open", "data-covers-browser": "" });
    expect(props.inert).toBeUndefined();
    expect(props["aria-hidden"]).toBeUndefined();
  });

  it("leaves a docked rail as it was", () => {
    const peek = { state: "open", surface: { onPointerEnter: () => {}, onPointerLeave: () => {} } } as never;
    expect(railSlotProps("shown", peek)).toMatchObject({ "data-rail": "shown", "data-rail-peek": undefined, inert: undefined });
  });
});
