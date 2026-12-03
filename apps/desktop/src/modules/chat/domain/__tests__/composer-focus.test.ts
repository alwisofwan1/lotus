import { describe, expect, it } from "vitest";

import { isFocusComposerShortcut } from "../composer-focus";

const key = (over: Partial<{ key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({
  key: "l",
  code: "KeyL",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});

describe("isFocusComposerShortcut", () => {
  it("is ⌘L on macOS and Ctrl+L elsewhere", () => {
    expect(isFocusComposerShortcut(key({ metaKey: true }), "MacIntel")).toBe(true);
    expect(isFocusComposerShortcut(key({ ctrlKey: true }), "MacIntel")).toBe(false);
    expect(isFocusComposerShortcut(key({ ctrlKey: true }), "Win32")).toBe(true);
    expect(isFocusComposerShortcut(key({ metaKey: true }), "Win32")).toBe(false);
  });

  it("leaves Shift, Alt and other letters alone", () => {
    expect(isFocusComposerShortcut(key({ metaKey: true, shiftKey: true, key: "L" }), "MacIntel")).toBe(false);
    expect(isFocusComposerShortcut(key({ metaKey: true, altKey: true, key: "¬" }), "MacIntel")).toBe(false);
    expect(isFocusComposerShortcut(key({ metaKey: true, key: "k", code: "KeyK" }), "MacIntel")).toBe(false);
  });

  it("reads the physical key on a non-Latin layout", () => {
    expect(isFocusComposerShortcut(key({ ctrlKey: true, key: "д" }), "Win32")).toBe(true);
  });
});
