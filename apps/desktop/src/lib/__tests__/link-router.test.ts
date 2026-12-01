import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getSettings = vi.fn();
const openBrowserPreviewWindow = vi.fn();
const openExternalLink = vi.fn();
vi.mock("@/lib/tauri/app", () => ({ getSettings: () => getSettings() }));
vi.mock("@/lib/tauri/browser-preview", () => ({ openBrowserPreviewWindow: (url: string) => openBrowserPreviewWindow(url) }));
vi.mock("@/lib/tauri-api", () => ({ openExternalLink: (url: string) => openExternalLink(url) }));

import {
  chooseLinkTarget,
  DEFAULT_BROWSER_LINK_SETTINGS,
  isFlipClick,
  openLink,
  readBrowserLinkSettings,
  registerLinkSurface,
  resetLinkRouterForTests,
} from "../link-router";
import { emitLotusSettingsChanged } from "@/modules/settings/services/settings-events";

const SYSTEM = { openLinksIn: "system" as const, localAlwaysLotus: true };

describe("chooseLinkTarget", () => {
  it("opens web links in Lotus by default, outside sites too", () => {
    expect(chooseLinkTarget("https://example.com/docs", DEFAULT_BROWSER_LINK_SETTINGS, false)).toBe("lotus");
    expect(chooseLinkTarget("http://localhost:3000/", DEFAULT_BROWSER_LINK_SETTINGS, false)).toBe("lotus");
  });

  it("follows the setting, but keeps local pages in Lotus while that toggle is on", () => {
    expect(chooseLinkTarget("https://example.com/", SYSTEM, false)).toBe("system");
    expect(chooseLinkTarget("http://127.0.0.1:5173/", SYSTEM, false)).toBe("lotus");
    expect(chooseLinkTarget("http://app.localhost:8080/", SYSTEM, false)).toBe("lotus");
    expect(chooseLinkTarget("http://localhost:3000/", { ...SYSTEM, localAlwaysLotus: false }, false)).toBe("system");
  });

  it("a ⌘-click opens the other one", () => {
    expect(chooseLinkTarget("https://example.com/", DEFAULT_BROWSER_LINK_SETTINGS, true)).toBe("system");
    expect(chooseLinkTarget("https://example.com/", SYSTEM, true)).toBe("lotus");
    expect(chooseLinkTarget("http://localhost:3000/", SYSTEM, true)).toBe("system");
  });

  it("sends every other scheme to the system, ⌘ or not", () => {
    expect(chooseLinkTarget("mailto:dev@example.com", DEFAULT_BROWSER_LINK_SETTINGS, false)).toBe("system");
    expect(chooseLinkTarget("tel:+100", DEFAULT_BROWSER_LINK_SETTINGS, true)).toBe("system");
    expect(chooseLinkTarget("not a url", DEFAULT_BROWSER_LINK_SETTINGS, false)).toBe("system");
  });
});

describe("readBrowserLinkSettings", () => {
  it("defaults anything missing or unknown", () => {
    expect(readBrowserLinkSettings({})).toEqual(DEFAULT_BROWSER_LINK_SETTINGS);
    expect(readBrowserLinkSettings({ browser: { openLinksIn: "elsewhere" } })).toEqual(DEFAULT_BROWSER_LINK_SETTINGS);
    expect(readBrowserLinkSettings({ browser: { openLinksIn: "system", localAlwaysLotus: false } }))
      .toEqual({ openLinksIn: "system", localAlwaysLotus: false });
  });
});

describe("isFlipClick", () => {
  it("is ⌘ on macOS and Ctrl elsewhere", () => {
    expect(isFlipClick({ metaKey: true }, "MacIntel")).toBe(true);
    expect(isFlipClick({ ctrlKey: true }, "MacIntel")).toBe(false);
    expect(isFlipClick({ ctrlKey: true }, "Win32")).toBe(true);
    expect(isFlipClick({ metaKey: true }, "Win32")).toBe(false);
    expect(isFlipClick(undefined, "MacIntel")).toBe(false);
  });
});

describe("openLink", () => {
  beforeEach(() => {
    resetLinkRouterForTests();
    getSettings.mockResolvedValue({});
    openBrowserPreviewWindow.mockResolvedValue({});
    openExternalLink.mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
  });

  it("uses the caller's own browser first", async () => {
    const here = vi.fn();
    await openLink(" https://example.com/ ", { here });
    expect(here).toHaveBeenCalledWith("https://example.com/");
    expect(openBrowserPreviewWindow).not.toHaveBeenCalled();
  });

  it("asks the nearest surface around the click, then the ones above it", async () => {
    const outer = document.createElement("div");
    const inner = document.createElement("div");
    const link = document.createElement("span");
    inner.appendChild(link);
    outer.appendChild(inner);
    document.body.appendChild(outer);
    const outerHandler = vi.fn(() => true);
    const innerHandler = vi.fn(() => false);
    registerLinkSurface(outer, outerHandler);
    registerLinkSurface(inner, innerHandler);

    await openLink("http://localhost:3000/", { click: { target: link } });
    expect(innerHandler).toHaveBeenCalledWith("http://localhost:3000/", link);
    expect(outerHandler).toHaveBeenCalledWith("http://localhost:3000/", link);
    expect(openBrowserPreviewWindow).not.toHaveBeenCalled();
  });

  it("falls back to the Lotus Browser window, then the system browser if that fails", async () => {
    await openLink("https://example.com/");
    expect(openBrowserPreviewWindow).toHaveBeenCalledWith("https://example.com/");

    openBrowserPreviewWindow.mockRejectedValueOnce(new Error("no window"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await openLink("https://example.com/");
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/");
  });

  it("sends mailto to the system and never to a surface", async () => {
    const surface = vi.fn(() => true);
    registerLinkSurface(document.body, surface);
    await openLink("mailto:dev@example.com", { click: { target: document.body } });
    expect(openExternalLink).toHaveBeenCalledWith("mailto:dev@example.com");
    expect(surface).not.toHaveBeenCalled();
  });

  it("applies a saved setting to the next click without a reload", async () => {
    await openLink("https://example.com/");
    expect(openBrowserPreviewWindow).toHaveBeenCalledTimes(1);
    emitLotusSettingsChanged({ browser: { openLinksIn: "system" } });
    await openLink("https://example.com/");
    expect(openExternalLink).toHaveBeenCalledWith("https://example.com/");
    expect(getSettings).toHaveBeenCalledTimes(1);
  });

  it("an unregistered surface is no longer asked", async () => {
    const handler = vi.fn(() => true);
    const off = registerLinkSurface(document.body, handler);
    off();
    await openLink("https://example.com/", { click: { target: document.body } });
    expect(handler).not.toHaveBeenCalled();
  });
});
