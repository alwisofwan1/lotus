/**
 * Where a clicked link opens: the one decision every link in the app goes through
 * (mockups/link-router.html, decided 2026-12-01).
 *
 * - `http(s)` links open in a Lotus browser by default, outside sites too. Settings › Browser ›
 *   "Open links in" switches them to the system browser.
 * - Local pages (`localhost`, `127.0.0.1`) stay in Lotus while "Local pages and files" is on.
 * - ⌘-click (Ctrl off macOS) opens the other one.
 * - Any other scheme (`mailto:`, `tel:`, `x-apple.systempreferences:`) goes to the system.
 *
 * "A Lotus browser" is the one nearest the click: the caller's own (`here`, Chat's Preview), then
 * the first surface registered on an ancestor of the clicked element (a Code workspace, a Canvas),
 * then the standalone Lotus Browser window.
 */
import { formatShortcut } from "@/lib/hotkeys/format-shortcut";
import { isMacPlatform } from "@/lib/platform";
import { getSettings } from "@/lib/tauri/app";
import { openBrowserPreviewWindow } from "@/lib/tauri/browser-preview";
import { openExternalLink } from "@/lib/tauri-api";
import {
  LOTUS_SETTINGS_CHANGED_EVENT,
  readLotusSettingsChangedDetail,
} from "@/modules/settings/services/settings-events";

export type LinkOpenPreference = "lotus" | "system";

/** `settings.json` → `browser`. */
export interface BrowserLinkSettings {
  openLinksIn: LinkOpenPreference;
  localAlwaysLotus: boolean;
}

export const DEFAULT_BROWSER_LINK_SETTINGS: BrowserLinkSettings = {
  openLinksIn: "lotus",
  localAlwaysLotus: true,
};

export function readBrowserLinkSettings(settings: unknown): BrowserLinkSettings {
  const raw = (settings as { browser?: unknown } | null | undefined)?.browser;
  if (!raw || typeof raw !== "object") return DEFAULT_BROWSER_LINK_SETTINGS;
  const { openLinksIn, localAlwaysLotus } = raw as Record<string, unknown>;
  return {
    openLinksIn: openLinksIn === "system" ? "system" : "lotus",
    localAlwaysLotus: localAlwaysLotus !== false,
  };
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::1]"]);

function webUrl(url: string): URL | null {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

export function isLocalPageUrl(url: string): boolean {
  const host = webUrl(url)?.hostname.toLowerCase();
  return Boolean(host && (LOOPBACK_HOSTS.has(host) || host.endsWith(".localhost")));
}

/** Where `url` goes. `flip` is the ⌘-click: the other of the two. */
export function chooseLinkTarget(url: string, settings: BrowserLinkSettings, flip: boolean): LinkOpenPreference {
  if (!webUrl(url)) return "system";
  const base = settings.localAlwaysLotus && isLocalPageUrl(url) ? "lotus" : settings.openLinksIn;
  if (!flip) return base;
  return base === "lotus" ? "system" : "lotus";
}

/** The click's ⌘ (macOS) or Ctrl (elsewhere). */
export function isFlipClick(click: LinkClick | null | undefined, platform?: string): boolean {
  if (!click) return false;
  return isMacPlatform(platform) ? Boolean(click.metaKey) : Boolean(click.ctrlKey);
}

// ---- Settings, cached: a click must not wait on a file read each time.

let cached: BrowserLinkSettings | null = null;
let listening = false;

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener(LOTUS_SETTINGS_CHANGED_EVENT, (event) => {
    const detail = readLotusSettingsChangedDetail(event);
    if (detail) cached = readBrowserLinkSettings(detail.settings);
  });
}

async function currentSettings(): Promise<BrowserLinkSettings> {
  listen();
  if (cached) return cached;
  try {
    cached = readBrowserLinkSettings(await getSettings());
  } catch {
    // Not cached: the next click reads again.
    return DEFAULT_BROWSER_LINK_SETTINGS;
  }
  return cached;
}

// ---- Surfaces: a part of the screen with a browser of its own.

/**
 * Opens `url` in this surface's browser. `origin` is the clicked element, inside the surface.
 * Returns false when the click is not one it can place (then the next surface up is asked).
 */
export type LinkSurfaceHandler = (url: string, origin: Element) => boolean;

const surfaces = new Map<Element, LinkSurfaceHandler>();

/** Registers `element` as a surface; returns the unregister. */
export function registerLinkSurface(element: Element, handler: LinkSurfaceHandler): () => void {
  surfaces.set(element, handler);
  return () => {
    if (surfaces.get(element) === handler) surfaces.delete(element);
  };
}

function openInNearestSurface(url: string, origin: Element | null): boolean {
  for (let element = origin; element; element = element.parentElement) {
    const handler = surfaces.get(element);
    if (handler && origin && handler(url, origin)) return true;
  }
  return false;
}

// ---- Opening.

/** The click that asked for a link: its target finds the nearest browser, ⌘ flips. */
export interface LinkClick {
  target?: EventTarget | null;
  metaKey?: boolean;
  ctrlKey?: boolean;
}

export interface OpenLinkOptions {
  click?: LinkClick | null;
  /** The caller's own browser, tried before any surface (Chat's Preview). */
  here?: (url: string) => void;
}

export async function openLink(url: string, options: OpenLinkOptions = {}): Promise<void> {
  const target = chooseLinkTarget(url, await currentSettings(), isFlipClick(options.click));
  const address = url.trim();
  if (target === "system") return openExternalLink(address);

  if (options.here) {
    options.here(address);
    return;
  }
  const origin = options.click?.target instanceof Element ? options.click.target : null;
  if (openInNearestSurface(address, origin)) return;
  try {
    await openBrowserPreviewWindow(address);
  } catch (error) {
    console.warn("[link-router] Lotus Browser window failed; opening the system browser", error);
    await openExternalLink(address);
  }
}

const TARGET_NAMES: Record<LinkOpenPreference, string> = { lotus: "Lotus Browser", system: "system browser" };

/** The hover line for a link: `Click: Lotus Browser · ⌘-click: system browser`. */
export function linkClickHint(url: string): string | null {
  if (!webUrl(url)) return null;
  void currentSettings();
  const settings = cached ?? DEFAULT_BROWSER_LINK_SETTINGS;
  const click = chooseLinkTarget(url, settings, false);
  const flip = chooseLinkTarget(url, settings, true);
  return `Click: ${TARGET_NAMES[click]} · ${formatShortcut("⌘")}-click: ${TARGET_NAMES[flip]}`;
}

/** Test seam: forget the cached settings and every surface. */
export function resetLinkRouterForTests() {
  cached = null;
  surfaces.clear();
}
