"use client";

import { CreditCard, Eye, EyeOff, FileDown, Globe, LockKeyhole, Pause } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";

import { trustBrowserSite } from "@/lib/browser-agent-settings";
import {
  answerBrowserAgent,
  bindBrowserAgent,
  browserPreviewSlotSuffix,
  getBrowserAgentState,
  listenBrowserAgentAsk,
  listenBrowserAgentAskDone,
  listenBrowserAgentNavigate,
  listenBrowserAgentStatus,
  listenBrowserReadGrant,
  listenBrowserReading,
  pauseBrowserAgent,
  setBrowserReadGrant,
  type BrowserAgentAsk,
  type BrowserAgentState,
  type BrowserReader,
} from "@/lib/tauri/browser-preview";
import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";
import { LOTUS_SETTINGS_CHANGED_EVENT } from "@/modules/settings/services/settings-events";

// Mockup: mockups/browser-agent-act.html (audit step 7b). Settings › Browser decides what agents
// may do; trusted sites need no click, other sites and sensitive steps ask in a strip above the page.
// mockups/browser-agent-navigate.html: the agent opens addresses here too, and its chip in the bar
// says what it does ("Nami · opening").

const POP_WIDTH = 340;
const POP_MARGIN = 8;

/** What the agent does in the bar now: its name, its colour, and the step. */
export interface BrowserAgentDoing {
  agent: string;
  color: string;
  verb: string;
}

/**
 * The agent of the chat or Code workspace next to this browser: what it may do here, and what it asks.
 * Bound as soon as the browser is on screen, even with nothing open, so the agent can open a page in
 * it (`onAgentNavigate`: go there as if typed in the bar).
 */
export function useBrowserAgent(
  slot: string,
  reader: BrowserReader | undefined,
  open: boolean,
  name: string,
  here: string | null,
  onAgentNavigate?: (url: string) => void,
) {
  const listening = Boolean(reader);
  const enabled = listening && open;
  const [doing, setDoing] = useState<BrowserAgentDoing | null>(null);
  const navigateRef = useRef(onAgentNavigate);
  useEffect(() => {
    navigateRef.current = onAgentNavigate;
  }, [onAgentNavigate]);
  const [state, setState] = useState<BrowserAgentState | null>(null);
  const [asks, setAsks] = useState<BrowserAgentAsk[]>([]);
  const [working, setWorking] = useState(false);
  const [popup, setPopup] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const [seen, setSeen] = useState({ slot, enabled, listening });
  if (seen.slot !== slot || seen.enabled !== enabled || seen.listening !== listening) {
    if (seen.slot !== slot || seen.listening !== listening) {
      setAsks([]);
      setDoing(null);
    }
    setSeen({ slot, enabled, listening });
    setState(null);
    setWorking(false);
    setPopup(false);
    setFailed(null);
  }
  const kind = reader?.kind;
  const id = reader?.id;

  // Bound while the browser is on screen here, so the agent never needs a click to start.
  useEffect(() => {
    if (!listening || !kind || !id) return;
    void bindBrowserAgent(slot, { kind, id }, name).then(refresh, () => {});
    return () => void bindBrowserAgent(slot, null).catch(() => {});
  }, [slot, listening, kind, id, name, refresh]);

  useEffect(() => {
    if (!listening) return;
    let live = true;
    void getBrowserAgentState(slot).then(
      (now) => {
        if (!live || !now) return;
        setState(now);
        setAsks((open) => merge(open, now.asks));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [slot, listening, here, tick]);

  useEffect(() => {
    if (!listening) return;
    let live = true;
    const suffix = browserPreviewSlotSuffix(slot);
    const offs: Array<() => void> = [];
    const keep = (un: () => void) => (live ? offs.push(un) : safeTauriUnlisten(un));
    void listenBrowserAgentAsk((ask) => {
      if (ask.label.endsWith(suffix)) setAsks((open) => merge(open, [ask]));
    }).then(keep);
    void listenBrowserAgentAskDone(({ id: done, label }) => {
      if (!label.endsWith(suffix)) return;
      setAsks((open) => open.filter((a) => a.id !== done));
      refresh();
    }).then(keep);
    void listenBrowserReadGrant(({ label }) => label.endsWith(suffix) && refresh()).then(keep);
    void listenBrowserReading(({ label, active }) => label.endsWith(suffix) && setWorking(active)).then(keep);
    void listenBrowserAgentNavigate(({ label, url }) => {
      if (label.endsWith(suffix)) navigateRef.current?.(url);
    }).then(keep);
    void listenBrowserAgentStatus((status) => {
      if (!status.label.endsWith(suffix)) return;
      setDoing(status.active && status.verb ? { agent: status.agent ?? "Agent", color: status.color ?? "#6d4fd8", verb: status.verb } : null);
    }).then(keep);
    window.addEventListener(LOTUS_SETTINGS_CHANGED_EVENT, refresh);
    return () => {
      live = false;
      offs.forEach((off) => safeTauriUnlisten(off));
      window.removeEventListener(LOTUS_SETTINGS_CHANGED_EVENT, refresh);
    };
  }, [slot, listening, refresh]);

  const allowHere = async () => {
    if (!reader) return;
    setFailed(null);
    try {
      await setBrowserReadGrant(slot, reader);
      setPopup(false);
      refresh();
    } catch (error) {
      // Said in the popup, which stays open: closing it silently read as "nothing happened".
      setFailed(error instanceof Error ? error.message : String(error));
    }
  };
  const pause = (paused: boolean) => {
    setState((s) => (s ? { ...s, paused } : s));
    void pauseBrowserAgent(slot, paused).then(refresh, refresh);
  };
  const answer = (ask: BrowserAgentAsk, choice: "deny" | "once" | "here" | "trust") => {
    setAsks((open) => open.filter((a) => a.id !== ask.id));
    const send = () => void answerBrowserAgent(ask.id, choice === "trust" ? "here" : choice).finally(refresh);
    // Trusted first, so the next request already finds the site in Settings.
    if (choice === "trust" && ask.site) void trustBrowserSite(ask.site).catch(() => {}).finally(send);
    else send();
  };
  const openPopup = (open: boolean) => {
    setFailed(null);
    setPopup(open);
  };
  return { enabled, state, asks, working, doing, popup, setPopup: openPopup, failed, allowHere, pause, answer };
}

function merge(open: BrowserAgentAsk[], more: BrowserAgentAsk[]): BrowserAgentAsk[] {
  const known = new Set(open.map((a) => a.id));
  return [...open, ...more.filter((a) => !known.has(a.id))];
}

export type BrowserAgent = ReturnType<typeof useBrowserAgent>;

/** The eye in the bar, after Pick: what the agent may do on this page, and a pause. */
export function BrowserAgentEye({ agent, reader, ready }: { agent: BrowserAgent; reader: BrowserReader; ready: boolean }) {
  const { state, working, popup, setPopup, failed, allowHere, pause } = agent;
  const eye = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties | null>(null);

  // Drawn on <body> under the eye, never inside the bar: a Code pane's header clips its children,
  // and only a popup on <body> is seen by the Preview's cover check, which then hides the page.
  useLayoutEffect(() => {
    if (!popup) return; // A stale place is measured again before the next paint.
    const measure = () => {
      const r = eye.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(POP_WIDTH, window.innerWidth - 2 * POP_MARGIN);
      const left = Math.max(POP_MARGIN, Math.min(r.right - width, window.innerWidth - width - POP_MARGIN));
      setPlace({ top: r.bottom + 6, left, width });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [popup]);

  useEffect(() => {
    if (!popup) return;
    const onKey = (event: globalThis.KeyboardEvent) => event.key === "Escape" && setPopup(false);
    // A click elsewhere closes it, as a menu does; the eye toggles it itself.
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !pop.current?.contains(target) && !eye.current?.contains(target)) setPopup(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [popup, setPopup]);

  if (!state || state.mode === "off") return null;
  const site = state.site ?? "this site";
  const acts = state.mode === "act";
  const can = acts ? "read and act on" : "read";
  const on = state.trusted || state.allowedHere;
  const who = reader.kind === "chat" ? "The agent in this chat" : "The agents in this workspace";

  if (state.paused) {
    return (
      <button
        type="button"
        className="chat-stage-nav chat-stage-read"
        data-paused
        aria-label="Resume the agent in this browser"
        title="Agent paused in this browser · click to resume"
        onClick={() => pause(false)}
      >
        <Pause size={14} aria-hidden />
      </button>
    );
  }
  const title = on
    ? `Agent can ${can} ${site}${working ? " · working now" : ""} · click to pause`
    : ready
      ? `Agent asks before it uses ${site} · click to allow it here`
      : "Open a page first";
  return (
    <>
      <button
        ref={eye}
        type="button"
        className="chat-stage-nav chat-stage-read"
        aria-label={on ? "Pause the agent in this browser" : "Let the agent use this site"}
        aria-pressed={on}
        aria-expanded={on ? undefined : popup}
        title={title}
        data-on={on || undefined}
        data-asking={popup || undefined}
        data-reading={(on && working) || undefined}
        disabled={!on && !ready}
        onClick={() => (on ? pause(true) : setPopup(!popup))}
      >
        {on ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
      </button>
      {popup && place && createPortal(
        // A dialog: the Preview steps aside while it is open, since the page draws above Lotus.
        <div ref={pop} className="chat-stage-read-pop" role="dialog" aria-label="Let the agent use this site?" style={place}>
          <h3>Let the agent use {site}?</h3>
          <p>{who} can then:</p>
          <ul>
            <li>read the page, take a screenshot, see console errors</li>
            {acts && <li>click, type and choose in the page</li>}
          </ul>
          <p className="chat-stage-read-warn">It sees the page as you do, signed in.</p>
          <p className="chat-stage-read-scope">
            Until this browser goes to another site. Passwords, payments and files still ask you first.
          </p>
          {failed && (
            <p className="chat-stage-read-failed" role="alert">
              {failed}
            </p>
          )}
          <div className="chat-stage-read-actions">
            <button type="button" className="chat-stage-read-btn" onClick={() => setPopup(false)}>
              Not now
            </button>
            <button type="button" className="chat-stage-read-btn" data-primary onClick={() => void allowHere()} autoFocus>
              Allow here
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

const SENSITIVE_ICON = { password: LockKeyhole, payment: CreditCard, file: FileDown } as const;

/** The agent's chip in the bar while it opens, moves or waits ("Nami · opening"). */
export function BrowserAgentChip({ doing, onOpen }: { doing: BrowserAgentDoing | null; onOpen?: () => void }) {
  if (!doing) return null;
  const waiting = doing.verb.startsWith("waiting");
  const style = { "--agent": doing.color } as CSSProperties;
  const inside = (
    <>
      {waiting ? <span className="chat-stage-agent-spin" aria-hidden /> : <span className="chat-stage-agent-dot" aria-hidden />}
      <span className="chat-stage-agent-text">
        {doing.agent} · {doing.verb}
      </span>
    </>
  );
  return onOpen ? (
    <button type="button" className="chat-stage-agent" style={style} title="See the steps so far" onClick={onOpen}>
      {inside}
    </button>
  ) : (
    <span className="chat-stage-agent" role="status" style={style} title={`${doing.agent} · ${doing.verb}`}>
      {inside}
    </span>
  );
}

/** The agent's question, one line above the page, never over it. ↵ allows, Esc denies. */
export function BrowserAgentAskBar({ agent }: { agent: BrowserAgent }) {
  const ask = agent.asks[0];
  const primary = useRef<HTMLButtonElement>(null);
  const askId = ask?.id;
  // Focus the answer, so ↵ and Esc work at once without stealing keys from anything else.
  useEffect(() => {
    if (askId) primary.current?.focus({ preventScroll: true });
  }, [askId]);
  if (!ask) return null;
  const sensitive = ask.kind === "sensitive";
  const Icon = sensitive && ask.sensitive ? SENSITIVE_ICON[ask.sensitive] : Globe;
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    agent.answer(ask, "deny");
  };
  const more = agent.asks.length - 1;
  return (
    <div className="chat-stage-ask" data-sensitive={sensitive || undefined} role="alertdialog" aria-label={`${ask.agent} wants to ${ask.what}`} onKeyDown={onKeyDown}>
      <span className="chat-stage-ask-icon" aria-hidden>
        <Icon size={14} />
      </span>
      <span className="chat-stage-ask-what">
        <span>
          {ask.agent} wants to <b>{ask.what}</b>
          {more > 0 && <span className="chat-stage-ask-more"> · {more} more</span>}
        </span>
        <span className="chat-stage-ask-why">{ask.why}</span>
      </span>
      <button type="button" className="chat-stage-ask-btn" data-link onClick={() => agent.answer(ask, "deny")}>
        Deny<kbd>esc</kbd>
      </button>
      {!sensitive && ask.site && (
        <button type="button" className="chat-stage-ask-btn" onClick={() => agent.answer(ask, "trust")}>
          Trust site
        </button>
      )}
      <button ref={primary} type="button" className="chat-stage-ask-btn" data-primary onClick={() => agent.answer(ask, sensitive ? "once" : "here")}>
        {sensitive || ask.kind === "open" ? "Allow once" : "Allow here"}
        <kbd>↵</kbd>
      </button>
    </div>
  );
}
