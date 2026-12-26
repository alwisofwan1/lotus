"use client";
import { useEffect } from "react";
import { checkAppUpdateIfStale } from "../services/app-update";
import { checkCliUpdatesIfStale, RECHECK_MS } from "../services/cli-updates";

const APP_RECHECK_MS = 60 * 60 * 1000;
/** Window focus re-checks too, but not more often than this (bb's numbers). */
const APP_FOCUS_MIN_MS = 15 * 60 * 1000;

/**
 * Looks for a new Lotus and new agent CLIs. Called once, by the app shell: every mode only draws what
 * this found, so an update is also found when Lotus opens straight on the Canvas.
 */
export function useUpdateChecks(): void {
  useEffect(() => {
    checkCliUpdatesIfStale();
    checkAppUpdateIfStale(0);
    const cliTimer = setInterval(() => checkCliUpdatesIfStale(), RECHECK_MS);
    const appTimer = setInterval(() => checkAppUpdateIfStale(APP_RECHECK_MS), APP_RECHECK_MS);
    const onFocus = () => checkAppUpdateIfStale(APP_FOCUS_MIN_MS);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(cliTimer);
      clearInterval(appTimer);
      window.removeEventListener("focus", onFocus);
    };
  }, []);
}
