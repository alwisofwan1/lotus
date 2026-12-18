import { afterEach, describe, expect, it } from "vitest";
import { canvasOverlayOpen } from "../canvas-open-overlay";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("canvasOverlayOpen", () => {
  it("is false when nothing is on the page", () => {
    expect(canvasOverlayOpen()).toBe(false);
  });

  it("ignores a menu inside a closed <details> (a Chat title's actions menu is always mounted)", () => {
    document.body.innerHTML = '<details><summary>v</summary><div role="menu"></div></details>';
    expect(canvasOverlayOpen()).toBe(false);
  });

  it("counts the same menu once its <details> is open", () => {
    document.body.innerHTML = '<details open><summary>v</summary><div role="menu"></div></details>';
    expect(canvasOverlayOpen()).toBe(true);
  });

  it("counts a dialog, and takes a custom selector", () => {
    document.body.innerHTML = '<div role="dialog"></div>';
    expect(canvasOverlayOpen()).toBe(true);
    document.body.innerHTML = '<div class="canvas-dock"></div>';
    expect(canvasOverlayOpen()).toBe(false);
    expect(canvasOverlayOpen('.canvas-dock, [role="menu"]')).toBe(true);
  });
});
