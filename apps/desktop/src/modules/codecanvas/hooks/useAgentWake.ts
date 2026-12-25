"use client";
import { useCallback, useEffect, useState } from "react";
import type { LiveAgentLaunchPhase } from "../services/live-agent-launch";

/** `asleep`: a conversation, no process. `waking`: Resume was pressed. `awake`: the card is leaving. */
export type AgentWakeStep = "asleep" | "waking" | "awake" | null;

/** The card never hides a CLI longer than this: it may be asking something we do not recognise. */
export const AGENT_WAKE_MAX_MS = 15_000;

/** What the Resume card shows while its agent starts, so the pane is never an empty terminal. */
export function useAgentWake(dormant: boolean, phase: LiveAgentLaunchPhase, ptyStatus: string) {
  const [step, setStep] = useState<AgentWakeStep>(null);
  const waking = step === "waking";
  const answered = phase === "ready" || phase === "running" || phase === "failed" || ptyStatus === "ended" || ptyStatus === "error";
  if (waking && answered) setStep("awake");

  useEffect(() => {
    if (!waking) return;
    const timer = window.setTimeout(() => setStep("awake"), AGENT_WAKE_MAX_MS);
    return () => window.clearTimeout(timer);
  }, [waking]);

  const wake = useCallback(() => setStep("waking"), []);
  const gone = useCallback(() => setStep(null), []);
  return { step: dormant ? ("asleep" as const) : step, wake, gone };
}
