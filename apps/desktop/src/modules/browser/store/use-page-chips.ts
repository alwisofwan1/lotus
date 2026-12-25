"use client";

import { useRef, useState } from "react";

import { readBrowserPageSelection } from "@/lib/tauri/browser-preview";
import { pageChip, selectionToAdd, type PageChipState, type ShownPage } from "../domain/page-context";

interface ChipState extends PageChipState {
  /** Text selected on the page, waiting in the composer. */
  selection: string | null;
  sentSelection: string | null;
}
const NOTHING: ChipState = { dismissed: null, sent: null, selection: null, sentSelection: null };

/**
 * "Ask about this page" (#377): the page each browser shows and the text selected on it, waiting
 * beside a composer. `of` names the browser: a chat, or a Code Browser pane.
 *
 * `keepsSelection`: a selection stays when the page goes elsewhere (a chat's composer); else it
 * goes with its page (Code, whose one composer serves many browsers).
 */
export function usePageChips({ keepsSelection }: { keepsSelection: boolean }) {
  const [shown, setShown] = useState<Record<string, ShownPage | null>>({});
  const [states, setStates] = useState<Record<string, ChipState>>({});
  const lastUrl = useRef<Record<string, string>>({});
  const stateOf = (of: string) => states[of] ?? NOTHING;
  const patch = (of: string, more: Partial<ChipState>) => setStates((all) => ({ ...all, [of]: { ...(all[of] ?? NOTHING), ...more } }));
  return {
    shown: (of: string): ShownPage | null => shown[of] ?? null,
    /** The page, unless removed or already sent. */
    page: (of: string): ShownPage | null => pageChip(shown[of] ?? null, stateOf(of)),
    selection: (of: string): string | null => stateOf(of).selection,
    onShown: (of: string, page: ShownPage | null) => {
      setShown((all) => ({ ...all, [of]: page }));
      // Another page (not the same one reloaded) brings the chip back.
      if (!page || page.url === lastUrl.current[of]) return;
      if (lastUrl.current[of] !== undefined) patch(of, { dismissed: null, sent: null, sentSelection: null, ...(keepsSelection ? {} : { selection: null }) });
      lastUrl.current[of] = page.url;
    },
    removePage: (of: string) => patch(of, { dismissed: shown[of]?.url ?? null }),
    removeSelection: (of: string) => patch(of, { selection: null }),
    /** The caret came into the composer: text selected on the page at `slot` joins the message. */
    readSelection: (of: string, slot: string) => {
      if (!shown[of]) return;
      readBrowserPageSelection(slot)
        .then((text) =>
          // Checked against the newest state: the focus right after a send must see `sentSelection`.
          setStates((all) => {
            const now = all[of] ?? NOTHING;
            const fresh = selectionToAdd(text, now.sentSelection);
            return fresh && fresh !== now.selection ? { ...all, [of]: { ...now, selection: fresh } } : all;
          }),
        )
        .catch(() => {});
    },
    /** They left with a message: neither comes back for the same page. */
    sent: (of: string, page: ShownPage | null, selection: string | null) => {
      if (page || selection) patch(of, { ...(page ? { sent: page.url } : {}), selection: null, ...(selection ? { sentSelection: selection } : {}) });
    },
  };
}
