import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasLevelFlash, levelFlashText } from "../CanvasLevelFlash";
import { canvasFrameOverviewStore } from "../../services/canvas-frame-overview-store";

const names = new Map([
  ["a", "Alpha"],
  ["b", "Beta"],
]);
const nameOf = (id: string) => names.get(id);
const board = { overview: false, spaceId: null };

describe("levelFlashText", () => {
  it("names the Overview with its chord when it opens", () => {
    expect(levelFlashText({ overview: false, spaceId: "a" }, { overview: true, spaceId: null }, nameOf, "⌃0")).toBe("Overview · ⌃0");
  });

  it("names the Space with the chord when it is entered from another level", () => {
    expect(levelFlashText({ overview: true, spaceId: null }, { overview: false, spaceId: "a" }, nameOf, "⌃0")).toBe("Alpha · ⌃0");
    expect(levelFlashText(board, { overview: false, spaceId: "b" }, nameOf, "⌃0")).toBe("Beta · ⌃0");
  });

  it("names only the Space on a switch between Spaces", () => {
    expect(levelFlashText({ overview: false, spaceId: "a" }, { overview: false, spaceId: "b" }, nameOf, "⌃0")).toBe("Beta");
  });

  it("says nothing on the way back to the plain board, or when nothing moved", () => {
    expect(levelFlashText({ overview: false, spaceId: "a" }, board, nameOf, "⌃0")).toBeNull();
    expect(levelFlashText({ overview: true, spaceId: null }, board, nameOf, "⌃0")).toBeNull();
    expect(levelFlashText(board, board, nameOf, "⌃0")).toBeNull();
  });

  it("drops the chord part when the chord is unbound", () => {
    expect(levelFlashText(board, { overview: true, spaceId: null }, nameOf)).toBe("Overview");
  });
});

describe("CanvasLevelFlash", () => {
  afterEach(() => {
    canvasFrameOverviewStore.close();
    vi.useRealTimers();
  });

  it("shows nothing on mount, flashes when the Overview opens, then fades", () => {
    vi.useFakeTimers();
    render(<CanvasLevelFlash names={names} chord="⌃0" />);
    const flash = screen.getByTestId("canvas-level-flash");
    expect(flash.dataset.on).toBeUndefined();
    act(() => canvasFrameOverviewStore.open({}, null, false, "a"));
    expect(flash.dataset.on).toBe("true");
    expect(flash.textContent).toBe("Overview · ⌃0");
    act(() => vi.advanceTimersByTime(800));
    expect(flash.dataset.on).toBeUndefined();
  });
});

describe("canvasFrameOverviewStore lastId", () => {
  it("keeps the Space the Overview was opened from until it closes", () => {
    canvasFrameOverviewStore.open({}, null, false, "a");
    expect(canvasFrameOverviewStore.get().lastId).toBe("a");
    canvasFrameOverviewStore.close();
    expect(canvasFrameOverviewStore.get().lastId).toBeNull();
  });
});
