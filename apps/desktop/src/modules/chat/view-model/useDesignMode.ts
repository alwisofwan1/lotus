"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { browserPreviewSlotSuffix, designCommand, listenBrowserDesign, listenBrowserPreviewLoad } from "@/lib/tauri/browser-preview";
import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";
import { pageNoteOf, readDesign, type DesignReport } from "../domain/design-notes";
import { dropBareNotes, newPage, numbersOf, onOpenNote, sendNotesOf, settleNotes, slotNotes, takeOpenNote } from "./design-notes-store";
import { hideProof, proofAfter, proofOver } from "./page-proof-store";
import { useNoteDictation } from "./useNoteDictation";

/** The card's colours, from the theme on screen: the page's shadow root cannot see Lotus's. */
function cardTheme(): Record<string, string> {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(`--ds-${name}`).trim();
  const text = token("text");
  return {
    surface: token("surface"),
    text,
    muted: token("text-muted"),
    quiet: token("text-quiet"),
    line: token("hairline"),
    accent: token("accent"),
    "on-accent": token("accent-text"),
    tint: `color-mix(in srgb, ${text} 6%, transparent)`,
    "tint-2": `color-mix(in srgb, ${text} 11%, transparent)`,
    edge: `0 0 0 1px ${token("border")}`,
    pop: `0 0 0 1px ${token("workbench-popover-border")}, ${token("workbench-popover-shadow")}`,
  };
}

const samePage = (a: string, b: string | null) => b !== null && a.split("#")[0] === b.split("#")[0];
const quietly = (action: Promise<unknown>) => void action.catch((reason: unknown) => console.warn("[Preview]", "design mode", reason));

interface DesignModeOptions {
  slot: string;
  /** Where the page is now; null while it has not said. */
  here: string | null;
  /** An agent works on the notes sent; the try-outs go when it is done. */
  working?: boolean;
  onReport: (report: DesignReport) => void;
  onNavigate: (url: string) => void;
  onFailed: () => void;
}

/** Design Mode of one browser: picking on or off, and its page kept in step with the notes. */
export function useDesignMode({ slot, here, working = false, onReport, onNavigate, onFailed }: DesignModeOptions) {
  const [picking, setPicking] = useState(false);
  const dictate = useNoteDictation(slot);
  const latest = useRef({ picking, here, working, onReport, onNavigate, onFailed, dictate });
  useEffect(() => {
    latest.current = { picking, here, working, onReport, onNavigate, onFailed, dictate };
  });
  /** A note to open once its page has loaded. */
  const waiting = useRef<string | null>(null);

  const start = useCallback(
    (on: boolean) =>
      designCommand(slot, { do: "start", picking: on, notes: slotNotes(slot).flatMap(pageNoteOf), numbers: numbersOf(slot), theme: cardTheme() }, { picking: on }),
    [slot],
  );

  // On, then off again (or gone from the screen): the page keeps its pins and takes no more clicks.
  useEffect(() => {
    if (!picking) return;
    hideProof(slot);
    start(true).catch((reason: unknown) => {
      console.warn("[Preview]", "start picking", reason);
      if (waiting.current) return;
      setPicking(false);
      latest.current.onFailed();
    });
    return () => {
      dropBareNotes(slot);
      quietly(start(false));
    };
  }, [picking, slot, start]);

  useEffect(() => {
    const showNote = () => {
      const ask = takeOpenNote(slot);
      if (!ask) return;
      setPicking(true);
      if (!samePage(ask.url, latest.current.here)) {
        // Its page first; the load below opens the note.
        waiting.current = ask.id;
        return latest.current.onNavigate(ask.url);
      }
      start(true)
        .then(() => designCommand(slot, { do: "open", id: ask.id }, { focus: true }))
        // Not loaded any more: Lotus is opening the page again.
        .catch(() => void (waiting.current = ask.id));
    };
    showNote();
    return onOpenNote(showNote);
  }, [slot, start]);

  useEffect(() => {
    const suffix = browserPreviewSlotSuffix(slot);
    const offs: (() => void)[] = [];
    let live = true;
    const keep = (off: () => void) => (live ? void offs.push(off) : safeTauriUnlisten(off));
    void listenBrowserDesign(({ label, local, payload }) => {
      if (!label.endsWith(suffix)) return;
      const asked = payload as { action?: unknown; id?: unknown; on?: unknown } | null;
      if (asked?.action === "dictate") return latest.current.dictate({ id: typeof asked.id === "string" ? asked.id : null, on: asked.on === true });
      const report = readDesign(payload);
      if (!report) return;
      latest.current.onReport(report);
      if (!report.picking) setPicking(false);
      if (report.send) sendNotesOf(slot, local);
    }).then(keep);
    void listenBrowserPreviewLoad(({ label, phase }) => {
      if (!label.endsWith(suffix) || phase !== "finished") return;
      newPage(slot);
      // The work may show only now: a page without hot reload.
      if (!latest.current.working) void proofAfter(slot);
      const open = waiting.current;
      waiting.current = null;
      if (!open && !latest.current.picking && slotNotes(slot).length === 0) return;
      quietly(start(open !== null || latest.current.picking).then(() => (open ? designCommand(slot, { do: "open", id: open }, { focus: true }) : undefined)));
    }).then(keep);
    return () => {
      live = false;
      offs.forEach(safeTauriUnlisten);
    };
  }, [slot, start]);

  // True at first: notes sent before this browser was shown again may be done by now.
  const worked = useRef(true);
  useEffect(() => {
    if (worked.current && !working) {
      settleNotes(slot);
      void proofAfter(slot);
    } else if (working && !worked.current) proofOver(slot);
    worked.current = working;
  }, [working, slot]);

  return { picking, setPicking };
}
