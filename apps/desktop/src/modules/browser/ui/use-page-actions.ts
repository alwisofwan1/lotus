"use client";

import { useCallback, useState } from "react";

import { goBackEmbeddedBrowserPreview, goForwardEmbeddedBrowserPreview, inspectEmbeddedBrowserPreview, reloadEmbeddedBrowserPreview } from "@/lib/tauri/browser-preview";
import { openExternalLink, openPathReference } from "@/lib/tauri-api";
import { addressOf, externalTarget } from "../domain/preview";
import type { NativePage } from "../native/use-native-page";
import { patchPage, placeOf } from "../store/pages";

/**
 * A step the person asked for that did not happen (#370): one red chip in the bar, and Retry does
 * it again. Internal steps (placing, showing, hiding the page) stay in the console.
 */
export interface Failed {
  what: string;
  retry: () => void;
}

/** What a person (or the agent, as if typed in the bar) does with the page at `slot`. */
export function usePageActions(slot: string, url: string | null, native: NativePage, onNavigate: (url: string) => void) {
  const [failed, setFailed] = useState<Failed | null>(null);
  const [seenUrl, setSeenUrl] = useState(url);
  if (url !== seenUrl) {
    setSeenUrl(url);
    setFailed(null);
  }
  /** Runs a step the person asked for; a failure shows as the red chip, with Retry. */
  const tried = useCallback((what: string, step: () => Promise<unknown>) => {
    const run = () => {
      setFailed(null);
      step().catch((reason: unknown) => {
        console.warn("[Preview]", what, reason);
        setFailed({ what, retry: run });
      });
    };
    run();
  }, []);

  const { page, waiting, error, again } = native;
  const at = placeOf(page);
  // A failed open is retried; a page loads again (Rust re-requests one that never arrived);
  // while waiting the poll already asks every second.
  const reload = () => {
    if (error) again();
    else if (!waiting && (!page.loading || page.stalled)) {
      patchPage(slot, { loading: true, stalled: false });
      tried("reload", () => reloadEmbeddedBrowserPreview(slot));
    }
  };
  const go = (value: string) => {
    const next = addressOf(value);
    // The same address again is a reload: as state it changes nothing, so nothing would load.
    if (next === (at ?? url)) reload();
    // Back to the address asked for after the page moved away: load it again.
    else if (next === url) {
      patchPage(slot, { opened: null, here: null });
      again();
    } else if (next) onNavigate(next);
  };
  const openOutside = () => {
    const now = at ?? url;
    const target = now ? externalTarget(now) : null;
    if (target?.kind === "web") tried("open it outside", () => openExternalLink(target.url));
    // The path is absolute, so the folder argument is never used to resolve it.
    else if (target?.kind === "file") tried("open it outside", () => openPathReference(target.path, "/"));
  };
  return {
    failed,
    setFailed,
    tried,
    reload,
    go,
    openOutside,
    back: () => tried("go back", () => goBackEmbeddedBrowserPreview(slot)),
    forward: () => tried("go forward", () => goForwardEmbeddedBrowserPreview(slot)),
    inspect: () => tried("open the inspector", () => inspectEmbeddedBrowserPreview(slot)),
  };
}
export type PageActions = ReturnType<typeof usePageActions>;
