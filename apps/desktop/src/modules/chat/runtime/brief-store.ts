import { useSyncExternalStore } from "react";
import { subscribeToAutomationChanges } from "@/modules/automation/services/automation-api";
import { briefSeenAt, getLatestBrief, markBriefSeen, type LatestBrief } from "./latest-brief";

/**
 * The newest morning brief, shared by the card over the window (BriefArrival, in AppShell) and
 * the rail row that opens it again (BriefNavRow) (#388, mockups/lotusbot-brief-arrival.html).
 * It loads on the first subscriber and again whenever Automations change.
 */
export interface BriefState {
  latest: LatestBrief | null;
  seenAt: number;
  sheetOpen: boolean;
}

let state: BriefState = { latest: null, seenAt: 0, sheetOpen: false };
const listeners = new Set<() => void>();
let stopWatching: (() => void) | null = null;

function set(next: Partial<BriefState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function load() {
  getLatestBrief().then(
    (latest) => set({ latest }),
    () => {},
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopWatching) {
    set({ seenAt: briefSeenAt() });
    load();
    stopWatching = subscribeToAutomationChanges(load);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  };
}

export function useBrief(): BriefState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

export function openBriefSheet(): void {
  if (state.latest) set({ sheetOpen: true });
}

/** Closed, or put away from the corner: seen for good on this Mac. */
export function putBriefAway(): void {
  if (state.latest) markBriefSeen(state.latest.brief.at);
  set({ sheetOpen: false, seenAt: briefSeenAt() });
}

/** The card in the corner: a brief not yet seen, and the sheet not open. */
export function briefWaiting(s: BriefState): boolean {
  return !!s.latest && !s.sheetOpen && s.latest.brief.at > s.seenAt;
}

/** The rail row: the brief came today (local time). */
export function briefIsToday(s: BriefState, now: number): boolean {
  return !!s.latest && new Date(s.latest.brief.at).toDateString() === new Date(now).toDateString();
}

/** Tests only. */
export function resetBriefStore(): void {
  stopWatching?.();
  stopWatching = null;
  listeners.clear();
  state = { latest: null, seenAt: 0, sheetOpen: false };
}
