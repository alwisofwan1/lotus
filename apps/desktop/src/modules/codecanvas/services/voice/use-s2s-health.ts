"use client";
import { useCallback, useMemo, useRef, useState } from "react";
import { recordS2sVoiceHealthDiagnostic } from "./s2s-voice-diagnostics";
import {
  INITIAL_HEALTH,
  type S2sHealthSnapshot,
  type S2sSessionRefs,
  type UpdateS2sHealth,
} from "./s2s-session-types";

/**
 * Live Voice health bookkeeping: the sanitized health snapshot (ref-first, so a per-audio-chunk
 * counter never re-renders) and the poller that reads the native transport's queue diagnostics.
 */

const NATIVE_DIAGNOSTICS_POLL_MS = 1_000;

export interface S2sHealthState {
  /** The rendered snapshot; `audioDeltas` may lag the ref. */
  health: S2sHealthSnapshot;
  /** What the hook returns: `health` with the ref's current `audioDeltas`. */
  healthView: S2sHealthSnapshot;
  healthRef: { current: S2sHealthSnapshot };
  updateHealth: UpdateS2sHealth;
}

export function useS2sHealth(): S2sHealthState {
  const [health, setHealth] = useState<S2sHealthSnapshot>(INITIAL_HEALTH);
  const healthRef = useRef<S2sHealthSnapshot>(INITIAL_HEALTH);

  const updateHealth = useCallback((patch: Partial<S2sHealthSnapshot>, record = false) => {
    const prev = healthRef.current;
    const next = { ...prev, ...patch };
    healthRef.current = next;
    // `audioDeltas` ticks per audio chunk: alone it re-renders nothing (the returned health reads the ref).
    if ((Object.keys(patch) as (keyof S2sHealthSnapshot)[]).some((k) => k !== "audioDeltas" && prev[k] !== next[k])) setHealth(next);
    if (record) {
      recordS2sVoiceHealthDiagnostic({
        socket: next.socket,
        mic: next.mic,
        playback: next.playback,
        tools: next.tools,
        audioDeltas: next.audioDeltas,
        ...(next.lastIssue ? { issue: next.lastIssue } : {}),
        ...(next.lastTool ? { lastTool: next.lastTool } : {}),
      });
    }
  }, []);

  // Deliberate render-time ref read: the per-chunk counter is picked up by whatever render comes
  // next, instead of forcing one render per audio chunk.
  /* eslint-disable react-hooks/refs */
  const audioDeltas = healthRef.current.audioDeltas;
  const healthView = useMemo(() => (health.audioDeltas === audioDeltas ? health : { ...health, audioDeltas }), [health, audioDeltas]);
  return { health, healthView, healthRef, updateHealth };
  /* eslint-enable react-hooks/refs */
}

export interface S2sNativeDiagnostics {
  start: (sid: string) => void;
  stop: () => void;
  /** Stop and forget the dropped-chunk count of the old socket. */
  reset: () => void;
}

export function createS2sNativeDiagnostics({
  portRef,
  updateHealth,
}: Pick<S2sSessionRefs, "portRef"> & { updateHealth: UpdateS2sHealth }): S2sNativeDiagnostics {
  let timer: number | null = null;
  let lastDropped = 0;

  const stop = () => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };

  const start = (sid: string) => {
    stop();
    if (typeof window === "undefined") return;
    timer = window.setInterval(() => {
      void portRef.current.s2s.diagnostics(sid)
        .then((diag) => {
          if (!diag) return;
          const dropped = diag.droppedAudioChunks;
          const droppedIncreased = dropped > lastDropped;
          lastDropped = dropped;
          updateHealth(
            {
              nativeQueueUsed: diag.queueUsed,
              nativeDroppedAudioChunks: dropped,
              ...(droppedIncreased ? { lastIssue: `Dropped ${dropped} mic audio chunks under load.` } : {}),
            },
            droppedIncreased,
          );
        })
        .catch(() => {});
    }, NATIVE_DIAGNOSTICS_POLL_MS);
  };

  const reset = () => {
    stop();
    lastDropped = 0;
  };

  return { start, stop, reset };
}
