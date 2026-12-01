import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hideLinkTip, showLinkTip } from "../link-hover-tip";

const card = () => document.querySelector<HTMLElement>(".ui-link-tip");

describe("link hover card", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    hideLinkTip();
    vi.useRealTimers();
  });

  it("shows the address and where a click and a ⌘-click go, after a short pause", () => {
    showLinkTip("http://localhost:3000/", { clientX: 40, clientY: 50 });
    expect(card()?.dataset.show).toBeUndefined();
    vi.advanceTimersByTime(300);
    expect(card()?.dataset.show).toBe("true");
    expect(card()?.textContent).toContain("http://localhost:3000/");
    expect(card()?.textContent).toMatch(/Click: Lotus Browser · .*-click: system browser/);
  });

  it("never shows when the pointer leaves first", () => {
    showLinkTip("https://example.com/", { clientX: 0, clientY: 0 });
    hideLinkTip();
    vi.advanceTimersByTime(300);
    expect(card()?.dataset.show).toBeUndefined();
  });

  it("hides on a key press, which moves the text under the pointer", () => {
    showLinkTip("https://example.com/", { clientX: 0, clientY: 0 });
    vi.advanceTimersByTime(300);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(card()?.dataset.show).toBeUndefined();
  });

  it("shows nothing for a link that is not a web address", () => {
    showLinkTip("mailto:dev@example.com", { clientX: 0, clientY: 0 });
    vi.advanceTimersByTime(300);
    expect(card()?.dataset.show).toBeUndefined();
  });
});
