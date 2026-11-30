import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThemeContext } from "@/contexts/ThemeContext";
import { getDesignTheme } from "@/lib/design-system";
import { RailFooter } from "../RailFooter";

function renderFooter(resolvedThemeMode: "dark" | "light") {
  const setThemePreference = vi.fn();
  render(
    <ThemeContext.Provider
      value={{
        theme: getDesignTheme(resolvedThemeMode),
        themeId: resolvedThemeMode,
        themePreference: "system",
        resolvedThemeMode,
        systemThemeMode: resolvedThemeMode,
        setThemeId: () => {},
        setThemePreference,
      }}
    >
      <RailFooter onOpenSettings={() => {}} />
    </ThemeContext.Provider>,
  );
  return setThemePreference;
}

describe("RailFooter", () => {
  it("pins the mode that is not on screen", () => {
    const setThemePreference = renderFooter("dark");
    fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }));
    expect(setThemePreference).toHaveBeenCalledWith("light", { x: expect.any(Number), y: expect.any(Number) });
  });

  it("flips back from light", () => {
    const setThemePreference = renderFooter("light");
    fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }));
    expect(setThemePreference).toHaveBeenCalledWith("dark", { x: expect.any(Number), y: expect.any(Number) });
  });

  // The hint is formatted for the platform, and jsdom reports none; each case names its own.
  function onPlatform(value: string, run: () => void) {
    Object.defineProperty(navigator, "platform", { configurable: true, value });
    try {
      run();
    } finally {
      Reflect.deleteProperty(navigator, "platform");
    }
  }

  it("draws the shortcut hints as keycaps, in Mac glyphs on a Mac", () => {
    onPlatform("MacIntel", () => {
      renderFooter("dark");
      expect(screen.getByText("⌘J").tagName).toBe("KBD");
    });
  });

  it("spells the hint with Ctrl off a Mac", () => {
    onPlatform("Win32", () => {
      renderFooter("dark");
      expect(screen.getByText("Ctrl+J").tagName).toBe("KBD");
    });
  });
});
