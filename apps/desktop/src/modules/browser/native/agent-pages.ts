"use client";

import { useEffect, useRef } from "react";

import { closeEmbeddedBrowserPreview, listenBrowserAgentOpen, listenBrowserAgentPage, type BrowserAgentOpenRequest } from "@/lib/tauri/browser-preview";
import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";

import { chatOfSlot } from "../domain/preview-tabs";
import type { BrowserView } from "../ui/BrowserViewStrip";
import { dropLiveBrowsers, touchLiveBrowser } from "./live-browsers";

// What Lotus Browsers keep across stage toggles, chat switches and Code panes, within one shared
// budget (live-browsers.ts). An agent's page can load with no bar on screen
// (browser_agent_nav/background.rs): it is recorded here, so opening that browser shows it as it is.

/** The address each kept browser was opened at. */
export const openedAt = new Map<string, string>();
/** Each browser's home (#372): the first page it opened, until "Make this home" moves it. */
export const homeOf = new Map<string, string>();
/** Each browser's viewport and zoom (#371), kept across hides like its page. */
export const viewOf = new Map<string, BrowserView>();

const closers = new Set<(slot: string) => void>();
/** Runs `closed` for each browser closed to make room. */
export const onBrowserClosed = (closed: (slot: string) => void): void => void closers.add(closed);

function close(slot: string): void {
  openedAt.delete(slot);
  closers.forEach((closed) => closed(slot));
  closeEmbeddedBrowserPreview(slot).catch((reason: unknown) => console.warn("[Preview]", reason));
}

/** `slot` shows a page now: it counts as live, and the pages that no longer fit close. */
export function keepBrowser(slot: string): void {
  touchLiveBrowser(slot).forEach(close);
}

/** Lotus loaded `url` in `slot` for an agent: the browser there is live, at this address. */
export function adoptAgentPage(slot: string, url: string): void {
  keepBrowser(slot);
  openedAt.set(slot, url);
  if (!homeOf.has(slot)) homeOf.set(slot, url);
}

/**
 * Closes the kept browser of every chat no longer in `liveThreadIds` (deleted, or archived): a
 * hidden browser still holds its memory, and it would wait for newer ones to evict it. A Code
 * pane's browser (`code-…`) is not a chat's; its pane closes it.
 */
export function pruneChatBrowsers(liveThreadIds: readonly string[]): void {
  const live = new Set(liveThreadIds);
  for (const slot of dropLiveBrowsers((id) => id.startsWith("code-") || live.has(chatOfSlot(id)))) {
    homeOf.delete(slot);
    viewOf.delete(slot);
    close(slot);
  }
}

/** Runs `onPage` for each page Lotus loaded for an agent itself, already adopted. */
export function useAgentPages(onPage: (slot: string, url: string) => void): void {
  const latest = useRef(onPage);
  useEffect(() => {
    latest.current = onPage;
  });
  useEffect(
    () =>
      subscribed(
        listenBrowserAgentPage(({ slot, url }) => {
          adoptAgentPage(slot, url);
          latest.current(slot, url);
        }),
      ),
    [],
  );
}

/** Runs `onOpen` when an agent wants its browser and none is on screen. */
export function useAgentOpen(onOpen: (request: BrowserAgentOpenRequest) => void): void {
  const latest = useRef(onOpen);
  useEffect(() => {
    latest.current = onOpen;
  });
  useEffect(() => subscribed(listenBrowserAgentOpen((request) => latest.current(request))), []);
}

/** A cleanup for a listener that may still be on its way. */
function subscribed(listening: Promise<() => void>): () => void {
  let live = true;
  let off: (() => void) | undefined;
  void listening.then((un) => {
    if (live) off = un;
    else safeTauriUnlisten(un);
  });
  return () => {
    live = false;
    safeTauriUnlisten(off);
  };
}
