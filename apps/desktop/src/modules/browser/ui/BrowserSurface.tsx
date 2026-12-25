"use client";

import "@/styles/browser.css";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { applyViewChange, stepZoom, viewportCssSize } from "@/lib/browser-viewport";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";
import { useSurfaceVisible } from "@/lib/surface-visible";
import { answerBrowserAgentView, answerBrowserDialog, type BrowserReader } from "@/lib/tauri/browser-preview";
import type { DesignReport } from "../domain/design-notes";
import type { ShownPage } from "../domain/page-context";
import { isDevAddress } from "../domain/page-problems";
import { awayFromHome, externalTarget } from "../domain/preview";
import type { BrowserView } from "../domain/view";
import { usePageEvent } from "../native/page-events";
import { seen } from "../native/use-covered";
import { useNativePage } from "../native/use-native-page";
import { useShownRun } from "../store/agent-steps-store";
import { useShownProof } from "../store/page-proof-store";
import type { MoveOffer } from "../store/move-hosts";
import { openSizes } from "../store/page-sizes-store";
import { pageOf, patchPage, placeOf, usePage } from "../store/pages";
import { useDesignMode } from "../store/useDesignMode";
import { AgentSteps } from "./AgentSteps";
import { AllSizes, useSizesView } from "./AllSizes";
import { BeforeAfter } from "./BeforeAfter";
import { BrowserAgentAskBar, useBrowserAgent } from "./BrowserAgentControl";
import { BrowserBar, type Finding } from "./BrowserBar";
import { BrowserDialogCard } from "./BrowserDialogCard";
import { ProblemsChip, ProblemsPanel, usePageLogs } from "./BrowserProblems";
import { BrowserViewStrip, STRIP_INLINE_MIN_WIDTH } from "./BrowserViewStrip";
import { PageNotice } from "./PageNotice";
import { usePageActions } from "./use-page-actions";

// Mockup: mockups/lotus-chat.fig, pages "05d Preview" and "05e Preview · Compare", option C (#284).

interface BrowserSurfaceProps {
  /** The native browser's slot: one browser per slot, kept loaded across hides. */
  slot: string;
  url: string | null;
  /** The chat's folder: a `file://` page may load from inside it. */
  root?: string;
  /** The address the chat mentioned, offered while nothing is open. */
  detected: { url: string; command: string | null } | null;
  onNavigate: (url: string) => void;
  /** Design Mode: the page's notes, each time one changes. */
  onNotes: (report: DesignReport) => void;
  /** The agent the notes went to still works on them: the page keeps showing what was tried out. */
  working?: boolean;
  /** On screen: false parks the native browser (it draws above the page, so CSS cannot hide it). */
  active?: boolean;
  /** Where the address bar draws; absent = above the page. */
  barSlot?: Element | null;
  /** Drawn in the bar before Pick (a Code pane's link chip). */
  barExtra?: ReactNode;
  /** A row under the bar. */
  tray?: ReactNode;
  /** ⌘⇧C toggles picking here; false when another browser on screen owns the shortcut. */
  shortcut?: boolean;
  /** The agent(s) next to this browser, who may use it as Settings › Browser allows (steps 7, 7b); absent = no eye. */
  reader?: BrowserReader;
  /** The name the agent's cursor shows in the page when no pane names it ("Claude"). */
  agentName?: string;
  /** Code panes: open this page in a second Browser pane beside this one. Absent: no button. */
  onOpenBeside?: (url: string) => void;
  /** Where this page can move to, asked when ⋯ opens. Absent: it stays here. */
  moveTo?: () => MoveOffer | null;
  /** "Ask agent" on a page problem (#375): hands its text to the agent's input. Absent: no button. */
  onAsk?: (text: string) => void;
  /** The page shown, once it has loaded; null while there is none (#377: the composer's page chip). */
  onShown?: (page: ShownPage | null) => void;
}

/** One Lotus Browser: its bar and its page. Chat's Preview, Code's Browser pane and a Canvas browser all draw it. */
export function BrowserSurface({ slot, url, root, detected, onNavigate, onNotes, working = false, active: asked = true, barSlot, barExtra, tray, shortcut = true, reader, agentName = "Agent", onOpenBeside, moveTo, onAsk, onShown }: BrowserSurfaceProps) {
  // A hidden mode or parked shell keeps this mounted at opacity 0; the native browser must park too.
  const active = useSurfaceVisible() && asked;
  const { dialog } = usePage(slot, url);
  // Before / after, the steps of an agent and all sizes are pictures in the page's place.
  const [proof, run] = [useShownProof(slot), useShownRun(slot)];
  const sizes = useSizesView(slot, working, proof !== null || run !== null);
  const native = useNativePage({ slot, url, root, active, sizing: sizes.busy, aside: dialog !== null || proof !== null || run !== null || sizes.shown });
  const { box, page, waiting, error, device } = native;
  const actions = usePageActions(slot, url, native, onNavigate);
  const at = placeOf(page);
  const here = page.here ?? url;
  /** There is a page to look at: not a wait, not an error. */
  const there = url !== null && !waiting && !error;
  const setView = (view: BrowserView) => patchPage(slot, { view });

  /** ⋯ is open: the bar shows the view strip instead of the address. */
  const [tuning, setTuning] = useState(false);
  const [finding, setFinding] = useState<Finding | null>(null);
  const [problemsOpen, setProblemsOpen] = useState(false);
  if (tuning && !url) setTuning(false);
  if (finding && !url) setFinding(null);
  const openFind = useCallback((words = "") => {
    setTuning(false);
    setFinding((was) => ({ turn: (was?.turn ?? 0) + 1, words }));
  }, []);
  const moreButton = useRef<HTMLButtonElement>(null);
  const closeStrip = () => {
    setTuning(false);
    requestAnimationFrame(() => moreButton.current?.focus({ preventScroll: true }));
  };
  /** The bar's width decides where the strip goes: in the bar, or a row under it. */
  const [barEl, setBarEl] = useState<HTMLFormElement | null>(null);
  const [barWidth, setBarWidth] = useState(Infinity);
  useEffect(() => {
    if (!barEl) return;
    const observer = new ResizeObserver(([entry]) => setBarWidth(entry.contentRect.width));
    observer.observe(barEl);
    return () => observer.disconnect();
  }, [barEl]);

  // The agent opens an address as if it was typed in the bar.
  const agent = useBrowserAgent(slot, reader, Boolean(url), agentName, here, actions.go, native.away);
  // Problems are for a page the human builds: a public site gets no chip, no panel and no reads.
  const devPage = isDevAddress(here);
  const logs = usePageLogs(slot, devPage && active && !waiting && !error);
  const { picking, setPicking } = useDesignMode({
    slot,
    here,
    working,
    onReport: onNotes,
    onNavigate,
    onFailed: () => actions.setFailed({ what: "start picking", retry: () => setPicking(true) }),
  });
  // Parked (another folder, focus mode): a pick mode left on would catch the next page's clicks.
  if (!active && picking) setPicking(false);

  // The page chip (#377) follows what is really on screen: the page's own address and name.
  const { title } = page;
  const shownUrl = there && active && title ? (at ?? url) : null;
  const shownRef = useRef(onShown);
  useEffect(() => {
    shownRef.current = onShown;
  });
  useEffect(() => {
    shownRef.current?.(shownUrl ? { url: shownUrl, title } : null);
  }, [shownUrl, title]);
  useEffect(() => () => shownRef.current?.(null), []);

  // ⌘+ / ⌘− / ⌘0 while the page has the keyboard zoom this page, as in other browsers. Elsewhere
  // they stay Lotus's Interface size. A device frame fits itself, so there they do nothing.
  usePageEvent("zoomKey", slot, ({ step }) => {
    const { view } = pageOf(slot);
    if (view.mode === "auto") setView({ ...view, zoom: step === 0 ? 1 : stepZoom(view.zoom, step === 1 ? "in" : "out") });
  });
  // An agent's lotus_browser_viewport: the same change the view strip makes, then what it shows.
  usePageEvent("agentView", slot, ({ id, view: change }) => {
    const next = applyViewChange(pageOf(slot).view, change);
    setView(next);
    const size = viewportCssSize(next, native.size());
    answerBrowserAgentView(id, { mode: next.mode, rotated: next.rotated, zoom: next.mode === "auto" ? next.zoom : "fit", ...size }).catch((reason: unknown) => console.warn("[Preview]", reason));
  });
  // ⌘F pressed inside the page: the page has the keyboard, so it tells Rust, which tells us.
  const keys = url !== null && active && shortcut;
  usePageEvent("findKey", slot, () => openFind(), keys);

  const onKey = (event: KeyboardEvent) => {
    // A mode kept mounted at opacity 0 still listens: only the browser someone can see takes it.
    if (box.current && !seen(box.current)) return;
    const mod = event.metaKey || event.ctrlKey;
    // ⌥⌘ on a Mac, Ctrl+Shift elsewhere. `code`: ⌥ turns the letter into another character on a Mac.
    const dev = (event.metaKey && event.altKey && !event.ctrlKey) || (event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey);
    if (mod && event.shiftKey && event.key.toLowerCase() === "c") {
      event.preventDefault();
      setPicking((on) => !on);
    } else if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
      event.preventDefault();
      openFind();
    } else if (dev && event.code === "KeyI") {
      event.preventDefault();
      actions.inspect();
    } else if (dev && event.code === "KeyJ") {
      // The page's problems (#375), the same chord family as the inspector.
      event.preventDefault();
      setProblemsOpen((on) => !on);
    } else if (event.key === "Escape") setPicking(false);
  };
  const keyRef = useRef(onKey);
  useEffect(() => {
    keyRef.current = onKey;
  });
  useEffect(() => {
    if (!keys) return;
    const listen = (event: KeyboardEvent) => keyRef.current(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [keys]);

  const [draft, setDraft] = useState<{ id: string; text: string } | null>(null);
  const answer = dialog && draft?.id === dialog.id ? draft.text : (dialog?.value ?? "");
  const answerDialog = (ok: boolean) => {
    if (!dialog) return;
    const { id, kind } = dialog;
    // Gone at once; the page's next question, if any, arrives as a new one.
    patchPage(slot, { dialog: null });
    actions.tried("answer the page", () => answerBrowserDialog(id, ok, kind === "prompt" ? answer : undefined));
  };

  const keyLabel = useFormatShortcut();
  const strip = tuning && !dialog && (
    <BrowserViewStrip
      view={page.view}
      onView={setView}
      onDone={closeStrip}
      onAllSizes={
        there && !(page.loading && !page.stalled)
          ? () => {
              setTuning(false);
              openSizes(slot);
            }
          : undefined
      }
      onMakeHome={at && awayFromHome(at, page.home) ? () => patchPage(slot, { home: at }) : undefined}
      onOpenOutside={url && externalTarget(at ?? url) ? actions.openOutside : undefined}
      onInspect={there ? actions.inspect : undefined}
      // ⌥⌘I on a Mac; Ctrl+Shift+I elsewhere, as in other browsers (Ctrl+Alt is AltGr there).
      inspectKeys={keyLabel("⌘") === "⌘" ? "⌥⌘I" : keyLabel("⇧⌘I")}
      move={moveTo?.()}
      onOpenBeside={
        onOpenBeside
          ? url
            ? () => {
                closeStrip();
                onOpenBeside(at ?? url);
              }
            : null
          : undefined
      }
    />
  );
  const stripInline = barWidth >= STRIP_INLINE_MIN_WIDTH;

  const bar = (
    <BrowserBar
      slot={slot}
      url={url}
      root={root}
      native={native}
      actions={actions}
      agent={agent}
      reader={reader}
      allSizes={sizes.shown}
      finding={finding}
      onFind={openFind}
      onFindDone={() => setFinding(null)}
      picking={picking}
      onPick={setPicking}
      problems={devPage && <ProblemsChip entries={logs.entries} page={logs.page} open={problemsOpen} onToggle={() => setProblemsOpen((on) => !on)} />}
      extra={barExtra}
      tuning={tuning}
      onTune={() => {
        setFinding(null);
        setTuning((on) => !on);
      }}
      strip={stripInline && strip}
      barRef={setBarEl}
      moreRef={moreButton}
    />
  );
  const framed = there && device;
  return (
    <section className="chat-stage" aria-label="Preview">
      {barSlot ? createPortal(bar, barSlot) : bar}
      {strip && !stripInline && <div className="chat-stage-tray">{strip}</div>}
      {tray}
      <BrowserAgentAskBar agent={agent} />
      <div ref={box} className="chat-stage-page" data-empty={!url || undefined} data-device={Boolean(framed) || undefined}>
        {framed && (
          <span className="chat-stage-device-cap" aria-live="polite">
            {device.label} · {device.deviceWidth} × {device.deviceHeight} · {Math.round(device.scale * 100)}%
          </span>
        )}
        <PageNotice url={url} native={native} detected={detected} onNavigate={onNavigate} />
        {url && !dialog && <BeforeAfter slot={slot} onAsk={onAsk} />}
        {!dialog && <AgentSteps slot={slot} working={working} onAsk={onAsk} />}
        {!dialog && <AllSizes slot={slot} agentName={agentName} onAsk={onAsk} onOpen={(mode) => setView({ ...page.view, mode, rotated: false })} />}
        {dialog && <BrowserDialogCard dialog={dialog} value={answer} onValue={(text) => setDraft({ id: dialog.id, text })} onAnswer={answerDialog} />}
      </div>
      {problemsOpen && devPage && there && (
        <ProblemsPanel slot={slot} entries={logs.entries} page={logs.page} onAsk={onAsk} onClear={logs.clear} onClose={() => setProblemsOpen(false)} />
      )}
    </section>
  );
}
