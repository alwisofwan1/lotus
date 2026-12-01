"use client";

import { Eye, EyeOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

import {
  browserPreviewSlotSuffix,
  getBrowserReadGrant,
  listenBrowserReadGrant,
  listenBrowserReading,
  setBrowserReadGrant,
  type BrowserReader,
  type BrowserReadGrant,
} from "@/lib/tauri/browser-preview";
import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";

// Mockup: mockups/browser-agent-read.html (audit step 7, read only, option A: per site).

const POP_WIDTH = 340;
const POP_MARGIN = 8;

function hostOf(address: string | null | undefined): string {
  if (!address) return "";
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

/** Whether the agent may read this browser, and whether it reads it now. */
export function useBrowserRead(slot: string, reader: BrowserReader | undefined, open: boolean) {
  const [grant, setGrant] = useState<BrowserReadGrant | null>(null);
  const [reading, setReading] = useState(false);
  const [asking, setAsking] = useState(false);
  /** The site the browser went to when reading turned off by itself. */
  const [leftFor, setLeftFor] = useState<string | null>(null);
  /** Why the last Allow did not work, e.g. the page has not loaded. */
  const [failed, setFailed] = useState<string | null>(null);
  const enabled = Boolean(reader) && open;
  const [seen, setSeen] = useState({ slot, enabled });
  if (seen.slot !== slot || seen.enabled !== enabled) {
    setSeen({ slot, enabled });
    setGrant(null);
    setReading(false);
    setAsking(false);
    setLeftFor(null);
    setFailed(null);
  }

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void getBrowserReadGrant(slot).then((now) => live && setGrant(now), () => {});
    const suffix = browserPreviewSlotSuffix(slot);
    let offGrant: (() => void) | undefined;
    let offReading: (() => void) | undefined;
    void listenBrowserReadGrant((change) => {
      if (!change.label.endsWith(suffix) || change.allowed) return;
      setGrant(null);
      setReading(false);
      if (change.reason === "other-site") setLeftFor(change.origin ?? null);
    }).then((un) => (live ? (offGrant = un) : safeTauriUnlisten(un)));
    void listenBrowserReading(({ label, active }) => {
      if (label.endsWith(suffix)) setReading(active);
    }).then((un) => (live ? (offReading = un) : safeTauriUnlisten(un)));
    return () => {
      live = false;
      safeTauriUnlisten(offGrant);
      safeTauriUnlisten(offReading);
    };
  }, [slot, enabled]);

  const allow = async () => {
    if (!reader) return;
    setFailed(null);
    try {
      setGrant(await setBrowserReadGrant(slot, reader));
      setAsking(false);
      setLeftFor(null);
    } catch (error) {
      // Said in the popup, which stays open: closing it silently read as "nothing happened".
      setFailed(error instanceof Error ? error.message : String(error));
      setAsking(true);
    }
  };
  const stop = () => {
    setGrant(null);
    setReading(false);
    void setBrowserReadGrant(slot, null).catch(() => {});
  };
  const ask = (open: boolean) => {
    setFailed(null);
    setAsking(open);
  };
  return { enabled, grant, reading, asking, setAsking: ask, leftFor, failed, allow, stop };
}

type BrowserRead = ReturnType<typeof useBrowserRead>;

/** The eye in the bar, after Pick, and the question it asks once. */
export function BrowserReadEye({ read, reader, here, ready }: { read: BrowserRead; reader: BrowserReader; here: string | null; ready: boolean }) {
  const { grant, reading, asking, setAsking, failed, allow, stop } = read;
  const site = hostOf(grant?.origin ?? here);
  const who = reader.kind === "chat" ? "The agent in this chat" : "The agents in this workspace";
  const eye = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<CSSProperties | null>(null);

  // Drawn on <body> under the eye, never inside the bar: a Code pane's header clips its children,
  // and only a popup on <body> is seen by the Preview's cover check, which then hides the page.
  useLayoutEffect(() => {
    if (!asking) return setPlace(null);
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
  }, [asking]);

  useEffect(() => {
    if (!asking) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setAsking(false);
    // A click elsewhere closes it, as a menu does; the eye toggles it itself.
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && !pop.current?.contains(target) && !eye.current?.contains(target)) setAsking(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [asking, setAsking]);

  const title = grant
    ? `Agent can read ${site}${reading ? " · reading now" : ""} · click to stop`
    : ready
      ? "Agent can't read this page · click to allow"
      : "Open a page first, then let the agent read it";
  return (
    <>
      <button
        ref={eye}
        type="button"
        className="chat-stage-nav chat-stage-read"
        aria-label={grant ? "Stop agent reading" : "Let the agent read this page"}
        aria-pressed={Boolean(grant)}
        aria-expanded={asking}
        title={title}
        data-on={grant ? true : undefined}
        data-asking={asking || undefined}
        data-reading={(grant && reading) || undefined}
        disabled={!grant && (!here || !ready)}
        onClick={() => (grant ? stop() : setAsking(!asking))}
      >
        {grant ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
      </button>
      {asking && place && createPortal(
        // A dialog: the Preview steps aside while it is open, since the page draws above Lotus.
        <div ref={pop} className="chat-stage-read-pop" role="dialog" aria-label="Let the agent read this page?" style={place}>
          <h3>Let the agent read this page?</h3>
          <p>{who} can then:</p>
          <ul>
            <li>read the page text and its links and fields</li>
            <li>take a screenshot</li>
            <li>see console errors and network requests</li>
          </ul>
          <p className="chat-stage-read-warn">It sees the page as you do, signed in.</p>
          <p className="chat-stage-read-scope">
            Only for <b>{site}</b>. It turns off by itself when this browser goes to another site.
          </p>
          {failed && (
            <p className="chat-stage-read-failed" role="alert">
              {failed}
            </p>
          )}
          <div className="chat-stage-read-actions">
            <button type="button" className="chat-stage-read-btn" onClick={() => setAsking(false)}>
              Not now
            </button>
            <button type="button" className="chat-stage-read-btn" data-primary onClick={() => void allow()} autoFocus>
              Allow reading
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** Said once when reading turned off because the browser went to another site. */
export function BrowserReadNotice({ read }: { read: BrowserRead }) {
  if (!read.leftFor || read.grant) return null;
  return (
    <div className="chat-stage-read-notice" role="status">
      Agent reading turned off: this is a different site.
      <button type="button" className="chat-stage-read-btn" onClick={() => void read.allow()}>
        Allow for {hostOf(read.leftFor)}
      </button>
    </div>
  );
}
