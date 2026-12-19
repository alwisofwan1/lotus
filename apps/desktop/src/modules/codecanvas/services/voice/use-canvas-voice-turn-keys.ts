"use client";
import { useEffect } from "react";

/**
 * The window keys of a Push-to-Talk turn: Escape cancels it, ⌘Enter (Ctrl+Enter off the Mac)
 * finishes a recording and sends it right away, and a bare Escape with no turn open ends a running
 * Live Voice session. Two listeners, in priority order: an ARMED capture-phase one while a capture
 * is open, then a permanent bubble-phase fallback (live turn first, then Live Voice).
 */

export interface CanvasVoiceTurnKeysOptions {
  /** Mic or transcription open: the capture-phase listener is armed. */
  capturingNow: boolean;
  /** The mic is recording: ⌘Enter can finish the turn. */
  recordingNow: boolean;
  /** A Push-to-Talk turn is live, delivery included. */
  turnLive: boolean;
  /** ⌘Enter while recording: mark the turn send-now and stop the mic. */
  sendNow: () => void;
  cancelRecording: () => void;
  liveRef: { current: { active: boolean; stop: () => void } };
}

export function useCanvasVoiceTurnKeys({
  capturingNow,
  recordingNow,
  turnLive,
  sendNow,
  cancelRecording,
  liveRef,
}: CanvasVoiceTurnKeysOptions): void {
  // Escape must cancel an in-flight capture from ANYWHERE, not just from the command bar.
  //
  // The bubble-phase listener below can't do it: xterm cancels every key it handles
  // (`Terminal.cancel` → `preventDefault()` + `stopPropagation()`), and Escape is one of them — it
  // writes \x1b to the PTY. So while a terminal has DOM focus the event dies before it reaches
  // window, and that is precisely the common case: dictating means an agent node is focused, and a
  // focused agent node means its xterm holds the caret. Capture phase on window runs before xterm's
  // own handler, which is the only place early enough to win.
  //
  // This deliberately overrides the canvas rule that "the terminal keeps its own Esc"
  // (see shouldDispatchCanvasHotkey) — but only for the seconds a capture is actually open, and only
  // because the mic is a modal state the user just entered with no other keyboard exit. The listener
  // is ARMED, not permanent: while no capture is in flight it isn't attached at all, so a terminal's
  // Escape is untouched the rest of the time.
  //
  // A long-lived Live Voice session is deliberately NOT handled here — it can run for minutes, and
  // stealing Escape from vim for that long is not a trade worth making. It stays on the bubble
  // listener below, where a terminal still keeps its own Escape.
  useEffect(() => {
    if (!capturingNow) return;
    const onEscapeCapture = (event: KeyboardEvent) => {
      // ⌘Enter (Ctrl+Enter off the Mac) while recording finishes the turn and sends it.
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && recordingNow) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        sendNow();
        return;
      }
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      // stopImmediatePropagation as well: other window-capture listeners (the canvas hotkey
      // dispatcher) resolve Escape to `exit-layer` and would blur whatever the user focused.
      event.stopPropagation();
      event.stopImmediatePropagation();
      cancelRecording();
    };
    window.addEventListener("keydown", onEscapeCapture, { capture: true });
    return () => window.removeEventListener("keydown", onEscapeCapture, { capture: true });
  }, [sendNow, cancelRecording, capturingNow, recordingNow]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape" && !mod && !e.altKey) {
        // Bare Escape only — ⌘/⌃/⌥+Escape are chords that belong to the OS and to other layers, and
        // this branch used to swallow them. Matches the guard on the capture listener above.
        //
        // That capture-phase listener normally consumes a bare Escape before this runs; this branch
        // is the fallback for the frame between the mic click and `starting` landing in state.
        // Any live turn, including one still delivering (terminals keep their Escape for that phase).
        if (turnLive) {
          e.preventDefault();
          cancelRecording();
        } else if (liveRef.current.active) {
          e.preventDefault();
          liveRef.current.stop();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancelRecording, liveRef, turnLive]);
}
