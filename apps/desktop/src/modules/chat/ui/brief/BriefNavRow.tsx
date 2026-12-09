"use client";
import { useEffect, useState } from "react";
import { briefWeekday } from "../../domain/morning-brief";
import { briefIsToday, openBriefSheet, useBrief } from "../../runtime/brief-store";

const STAR = "M50 2l7 10 12-5 2 12 13 1-4 12 11 7-9 9 7 11-12 4 1 13-13-2-5 12-10-8-10 8-5-12-13 2 1-13-12-4 7-11-9-9 11-7-4-12 13-1 2-12 12 5z";

/** Minutes are enough: the row only has to go away once the day is over. */
function useNow(everyMs = 5 * 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(tick);
  }, [everyMs]);
  return now;
}

/**
 * The day's brief in the rail, under Tasks (#388, mockups/lotusbot-brief-arrival.html): only on
 * the day it came, so the rail stays quiet the rest of the time. A click opens the sheet again.
 */
export function BriefNavRow() {
  const state = useBrief();
  const now = useNow();
  if (!state.latest || !briefIsToday(state, now)) return null;
  const { brief } = state.latest;
  const day = briefWeekday(brief.at);
  const count = brief.newCount + brief.againCount;
  return (
    <button type="button" className="ws-rail-nav-item brief-nav-row" onClick={openBriefSheet} title={`Open the ${day} brief`}>
      <svg className="brief-nav-star" viewBox="0 0 100 100" width={15} height={15} aria-hidden>
        <path d={STAR} />
      </svg>
      <span className="ws-rail-nav-label">{day} brief</span>
      {count > 0 ? <span className="brief-nav-count">{brief.newCount > 0 ? `${brief.newCount} new` : `${brief.againCount} waiting`}</span> : null}
    </button>
  );
}
