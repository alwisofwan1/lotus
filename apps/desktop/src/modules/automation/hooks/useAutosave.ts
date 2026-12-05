"use client";

import { useEffect, useRef, useState } from "react";

/** How a setting that saves itself stands: shown next to it as a quiet word. */
export type AutosaveStatus = "idle" | "pending" | "saving" | "saved" | "error";

/** Quiet time after the last change before a save starts. */
export const AUTOSAVE_DELAY_MS = 600;

/**
 * Saves a setting on its own a moment after the last change (mockup › 07b: no Save step).
 *
 * `key` is a snapshot of what would be saved (a JSON string); `null` turns autosave off. The first
 * key is taken as already saved. `save` resolves to whether it saved: a refusal (an invalid value,
 * the backend's error) keeps the edit and is not retried until the key changes again. A change still
 * waiting when the component unmounts (the editor closes) is saved then, so nothing typed is lost.
 */
export function useAutosave(key: string | null, save: () => Promise<boolean>, delay = AUTOSAVE_DELAY_MS): AutosaveStatus {
  const [savedKey, setSavedKey] = useState(key);
  const [attempt, setAttempt] = useState<{ key: string; status: "saving" | "saved" | "error" } | null>(null);
  const saveRef = useRef(save);
  const latest = useRef({ key, savedKey });

  useEffect(() => {
    saveRef.current = save;
    latest.current = { key, savedKey };
  });

  useEffect(() => {
    if (key === null || key === savedKey) return;
    const timer = setTimeout(() => {
      setAttempt({ key, status: "saving" });
      void saveRef.current().then((ok) => {
        setAttempt({ key, status: ok ? "saved" : "error" });
        if (ok) setSavedKey(key);
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [key, savedKey, delay]);

  // Closing the editor mid-pause still saves what was typed.
  useEffect(
    () => () => {
      const { key: last, savedKey: saved } = latest.current;
      if (last !== null && last !== saved) void saveRef.current();
    },
    [],
  );

  if (key === null) return "idle";
  if (attempt?.key === key) return attempt.status;
  if (key !== savedKey) return "pending";
  return attempt ? "saved" : "idle";
}

/** The word shown for a status; empty while nothing has changed. */
export function autosaveLabel(status: AutosaveStatus): string {
  return { idle: "", pending: "Saving…", saving: "Saving…", saved: "Saved", error: "Not saved" }[status];
}
