import { describe, expect, it } from "vitest";
import { placeMenu } from "../FrameTabMenu";

const view = { width: 1200, height: 800 };
const menu = { width: 232, height: 220 };

describe("placeMenu", () => {
  it("left-aligns under an anchor with room on the right", () => {
    expect(placeMenu({ left: 100, right: 160, top: 10, bottom: 40 }, menu, view)).toEqual({ left: 100, top: 46, side: "start" });
  });

  it("right-aligns under the Top Bar Add at the window edge, so no text is cut off", () => {
    const place = placeMenu({ left: 1110, right: 1190, top: 10, bottom: 40 }, menu, view);
    expect(place).toEqual({ left: 1190 - 232, top: 46, side: "end" });
    expect(place.left + menu.width).toBeLessThanOrEqual(view.width - 8);
  });

  it("stays inside the window when the anchor is wider than the room left", () => {
    expect(placeMenu({ left: 1150, right: 1199, top: 10, bottom: 40 }, menu, view).left).toBe(1200 - 8 - 232);
    expect(placeMenu({ left: 2, right: 20, top: 10, bottom: 40 }, menu, { width: 200, height: 800 }).left).toBe(8);
  });

  it("opens upward when there is no room below", () => {
    expect(placeMenu({ left: 100, right: 160, top: 700, bottom: 730 }, menu, view).top).toBe(700 - 6 - 220);
  });
});
