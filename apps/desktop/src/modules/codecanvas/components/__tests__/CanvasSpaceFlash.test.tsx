import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { CanvasSpaceFlash, SPACE_FLASH_MS } from "../CanvasSpaceFlash";
import { canvasSpaceFlashStore } from "../../services/canvas-space-flash-store";

afterEach(() => vi.useRealTimers());

describe("CanvasSpaceFlash", () => {
  it("shows the Space name in its colour, then clears itself", () => {
    vi.useFakeTimers();
    const { container } = render(<CanvasSpaceFlash />);
    expect(container.querySelector(".canvas-space-flash")).toBeNull();

    act(() => canvasSpaceFlashStore.show("Auth", "#A8BB72"));
    const flash = container.querySelector(".canvas-space-flash") as HTMLElement;
    expect(flash).toHaveTextContent("Auth");
    expect(flash).toHaveAttribute("aria-hidden", "true");
    expect(flash.style.getPropertyValue("--space-color")).toBe("#A8BB72");

    act(() => vi.advanceTimersByTime(SPACE_FLASH_MS));
    expect(container.querySelector(".canvas-space-flash")).toBeNull();
  });

  it("replays when the same Space is flown to again", () => {
    vi.useFakeTimers();
    const { container } = render(<CanvasSpaceFlash />);
    act(() => canvasSpaceFlashStore.show("Auth", "red"));
    const first = container.querySelector(".canvas-space-flash");
    act(() => canvasSpaceFlashStore.show("Auth", "red"));
    expect(container.querySelector(".canvas-space-flash")).not.toBe(first);
  });

  it("stops listening once unmounted", () => {
    const { unmount } = render(<CanvasSpaceFlash />);
    unmount();
    expect(() => canvasSpaceFlashStore.show("Auth", "red")).not.toThrow();
  });
});
