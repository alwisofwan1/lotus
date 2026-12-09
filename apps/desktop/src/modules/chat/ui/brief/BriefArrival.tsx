"use client";
import "@/styles/chat.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { subscribeToAutomationChanges } from "@/modules/automation/services/automation-api";
import { briefWeekday } from "../../domain/morning-brief";
import { briefSeenAt, getLatestBrief, markBriefSeen, type LatestBrief } from "../../runtime/latest-brief";
import { MorningBrief, OPEN_THREAD_EVENT, captionCount, coverStyle, type OpenThreadDetail } from "../timeline/MorningBrief";

const openThread = (detail: OpenThreadDetail) => window.dispatchEvent(new CustomEvent<OpenThreadDetail>(OPEN_THREAD_EVENT, { detail }));

const STAR = "M50 2l7 10 12-5 2 12 13 1-4 12 11 7-9 9 7 11-12 4 1 13-13-2-5 12-10-8-10 8-5-12-13 2 1-13-12-4 7-11-9-9 11-7-4-12 13-1 2-12 12 5z";

/**
 * A new morning brief, over the whole Lotus window (#388, mockups/lotusbot-brief-arrival.html,
 * option A): a small deck of cards lands in the bottom-right corner on any view; a click opens
 * the brief as a sheet over the window, so the user stays where they were. × puts it away; the
 * brief itself always stays in LotusBot's chat. A brief that came while Lotus was closed shows at
 * the next start, because "seen" is kept by the brief's time, not by the arrival. Mounted in
 * AppShell, so it reaches the canvas route too; it opens things through window events the
 * workspace shell answers.
 */
export function BriefArrival() {
  const [latest, setLatest] = useState<LatestBrief | null>(null);
  const [seenAt, setSeenAt] = useState(() => briefSeenAt());
  const [open, setOpen] = useState(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    const load = () =>
      getLatestBrief().then(
        (next) => live.current && setLatest(next),
        () => {},
      );
    load();
    const off = subscribeToAutomationChanges(load);
    return () => {
      live.current = false;
      off();
    };
  }, []);

  const putAway = useCallback(() => {
    if (latest) markBriefSeen(latest.brief.at);
    setSeenAt(briefSeenAt());
    setOpen(false);
  }, [latest]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      putAway();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, putAway]);

  if (!latest || (!open && latest.brief.at <= seenAt)) return null;
  const { brief, automation } = latest;
  const day = briefWeekday(brief.at);
  const count = brief.newCount || brief.againCount;

  if (!open) {
    return (
      <div className="brief-deck">
        <button type="button" className="brief-deck-open" aria-label={`Open the ${day} brief`} onClick={() => setOpen(true)}>
          <span className="brief-deck-card brief-deck-card--2" aria-hidden />
          <span className="brief-deck-card brief-deck-card--1" aria-hidden />
          <span className="brief-deck-card brief-deck-top">
            <span className="brief-deck-cover" style={coverStyle(brief.at)}>
              <span className="brief-deck-title">
                <i>The</i> <b>{day} Brief</b>
              </span>
            </span>
            <span className="brief-deck-body">
              <span className="brief-deck-lead">{brief.lead}</span>
              <span className="brief-deck-meta">{captionCount(brief)}</span>
            </span>
          </span>
          {count > 0 && (
            <span className="brief-deck-seal" aria-hidden>
              <svg viewBox="0 0 100 100">
                <path d={STAR} />
              </svg>
              <span>{count}</span>
            </span>
          )}
        </button>
        <button type="button" className="brief-deck-x" aria-label="Put the brief away" onClick={putAway}>
          ×
        </button>
      </div>
    );
  }

  return (
    <div className="brief-scrim" onMouseDown={(e) => e.target === e.currentTarget && putAway()}>
      <div className="brief-sheet" role="dialog" aria-modal="true" aria-label={`The ${day} brief`}>
        <MorningBrief
          brief={brief}
          automation={automation}
          onOpenThread={(threadId) => openThread({ threadId })}
          onOpened={putAway}
        />
        <div className="brief-sheet-foot">
          <span>Esc to close. The brief stays in LotusBot.</span>
          <button type="button" className="brief-sheet-btn" onClick={putAway}>
            Later
          </button>
          <button
            type="button"
            className="brief-sheet-btn brief-sheet-btn--primary"
            onClick={() => {
              putAway();
              openThread({});
            }}
          >
            Talk about it in LotusBot →
          </button>
        </div>
      </div>
    </div>
  );
}
