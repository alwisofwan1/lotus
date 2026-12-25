// The address as a command bar (mockups/lotus-browser-chrome.html, Lotus Task #373): what a
// focused address offers for what is typed in it. Pure; the bar runs the item that is picked.

import { VIEWPORT_PRESETS, type ViewportMode } from "@/lib/browser-viewport";

import { isFilePath } from "./preview";

export type CommandItem =
  | { id: string; kind: "go"; url: string }
  | { id: string; kind: "search"; query: string; url: string }
  | { id: string; kind: "find"; query: string }
  | { id: string; kind: "home"; url: string }
  | { id: string; kind: "viewport"; mode: ViewportMode };

export interface CommandContext {
  /** The page shown now, or null when nothing is open. */
  here: string | null;
  home: string | null;
  /** Home is somewhere else than `here`. */
  away: boolean;
  mode: ViewportMode;
}

/** Text a browser would open as an address rather than search for. */
export function looksLikeAddress(typed: string): boolean {
  const value = typed.trim();
  // A file's name may hold spaces.
  if (/^file:\/\//i.test(value) || isFilePath(value)) return true;
  if (!value || /\s/.test(value)) return false;
  if (/^https?:\/\//i.test(value)) return true;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/\S*)?$/i.test(value)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/\S*)?$/.test(value)) return true;
  return /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(value);
}

export function webSearchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query.trim())}`;
}

/**
 * The items for `typed`, best first: Enter runs the first. Unchanged text (the page's own
 * address, as focusing selects it) offers nothing, so a click in the address does not make the
 * page step aside for a still: the list opens once something is typed.
 */
export function commandItems(typed: string, context: CommandContext, address: (value: string) => string | null): CommandItem[] {
  const value = typed.trim();
  const unchanged = !value || (context.here !== null && address(value) === context.here);
  const items: CommandItem[] = [];
  if (unchanged) return items;
  const url = address(value);
  const go: CommandItem | null = url ? { id: "go", kind: "go", url } : null;
  const search: CommandItem = { id: "search", kind: "search", query: value, url: webSearchUrl(value) };
  if (looksLikeAddress(value)) {
    if (go) items.push(go);
    items.push(search);
  } else {
    items.push(search);
    // One word may still be a host on this network ("intranet"); never a sentence.
    if (go && !/\s/.test(value)) items.push(go);
  }
  if (context.here) items.push({ id: "find", kind: "find", query: value });
  if (context.here) {
    if (context.home && context.away) items.push({ id: "home", kind: "home", url: context.home });
    items.push({ id: "viewport", kind: "viewport", mode: context.mode === "auto" ? "mobile" : "auto" });
  }
  return items;
}

/** What a viewport item says. */
export function viewportItemLabel(mode: ViewportMode): string {
  if (mode === "auto") return "Back to Auto";
  const { label, width, height } = VIEWPORT_PRESETS[mode];
  return `View as ${label} · ${width} × ${height}`;
}
