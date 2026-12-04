"use client";

import { closeEmbeddedBrowserPreview } from "@/lib/tauri/browser-preview";

import { touchBrowser } from "../domain/preview";

// One budget for every Lotus Browser page kept alive (#366, #370): Chat Previews and Code pane
// browsers together. A hidden page still holds its memory, so past the budget the one seen
// longest ago closes; a page on screen never does. Canvas browsers are not counted.

/** Live slots, the one seen longest ago first. */
let live: string[] = [];
/** Slots on screen now: never closed to make room. */
const shown = new Set<string>();

export const isLiveBrowser = (slot: string): boolean => live.includes(slot);

/** `slot` is seen now: it moves last, and the slots that no longer fit are returned, already forgotten, to close. */
export function touchLiveBrowser(slot: string): string[] {
  const { loaded, evicted } = touchBrowser(live, slot, shown);
  live = loaded;
  return evicted;
}

/** Whether `slot` is on screen; a shown slot is never evicted. */
export function markBrowserShown(slot: string, on: boolean): void {
  if (on) shown.add(slot);
  else shown.delete(slot);
}

/** `slot` no longer counts: its browser is closed or never opened. */
export function forgetLiveBrowser(slot: string): void {
  live = live.filter((id) => id !== slot);
  shown.delete(slot);
}

/** Live slots that `keep` rejects, forgotten and returned to close. */
export function dropLiveBrowsers(keep: (slot: string) => boolean): string[] {
  const gone = live.filter((slot) => !keep(slot));
  for (const slot of gone) forgetLiveBrowser(slot);
  return gone;
}

/** Closes `slot`'s browser for good (its pane or workspace closed) and frees its place. */
export function closeLiveBrowser(slot: string): Promise<unknown> {
  forgetLiveBrowser(slot);
  return closeEmbeddedBrowserPreview(slot);
}
