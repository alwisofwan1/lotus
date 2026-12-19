"use client";
import { useCallback, useRef, useState } from "react";
import type { CanvasVoiceContext } from "./canvas-voice-context";
import type { VoiceMode } from "./voice-mode";
import type { VoiceTurnTarget } from "@/modules/voice-core/voice-adapter";

/**
 * The open Push-to-Talk capture's mic-open snapshot: the forced mode, the canvas context and the
 * Composer Target when the mic opened, whether ⌘Enter ended it, and the spectrum-based speech
 * quality. Only `captureRoute` is React state (the bar draws it); the rest are refs read once at
 * finalize time, so nothing here repaints the bar mid-capture.
 */

export interface CanvasCaptureRoute {
  context: CanvasVoiceContext;
  forcedMode: VoiceMode | null;
}

export interface CaptureAudioQuality {
  frames: number;
  peak: number;
  startedAt: number;
}

/** What a finished capture hands to delivery; the capture is cleared when it is taken. */
export interface CaptureSnapshot {
  forcedMode: VoiceMode | null;
  voiceContext: CanvasVoiceContext | null;
  /** Only with the context it came from: a turn without a mic-open snapshot has no locked target. */
  target: VoiceTurnTarget | null | undefined;
  sendNow: boolean;
}

export interface CanvasVoiceCapture {
  captureRoute: CanvasCaptureRoute | null;
  handleSpectrum: (bands: number[]) => void;
  /** The mic is about to open: reset quality and ⌘Enter, publish the snapshot. */
  begin: (context: CanvasVoiceContext, forcedMode: VoiceMode | null) => void;
  /** ⌘Enter while recording: send this turn right away. */
  markSendNow: () => void;
  /** The capture's speech quality so far; resets it. */
  takeAudioQuality: () => CaptureAudioQuality;
  /** A transcript held for review: drop the route, it will not be delivered. */
  dropRoute: () => void;
  take: () => CaptureSnapshot;
  clear: () => void;
}

const EMPTY_QUALITY: CaptureAudioQuality = { frames: 0, peak: 0, startedAt: 0 };

export function useCanvasVoiceCapture(onSpectrum: (bands: number[]) => void): CanvasVoiceCapture {
  const forcedModeRef = useRef<VoiceMode | null>(null);
  const voiceContextRef = useRef<CanvasVoiceContext | null>(null);
  /** The Composer Target when the mic opened: the turn goes there whatever has focus later. */
  const targetRef = useRef<VoiceTurnTarget | null>(null);
  /** This turn was ended with ⌘Enter: it is sent right away, whatever Send Right Away says. */
  const sendNowRef = useRef(false);
  // The one piece of capture state the UI renders, so it IS React state (the refs above are read-only
  // bookkeeping consumed at finalize time and must never repaint the bar mid-capture).
  const [captureRoute, setCaptureRoute] = useState<CanvasCaptureRoute | null>(null);
  const audioQualityRef = useRef<CaptureAudioQuality>({ ...EMPTY_QUALITY });

  const handleSpectrum = useCallback((bands: number[]) => {
    const level = bands.length > 0 ? bands.reduce((sum, value) => sum + Math.max(0, value), 0) / bands.length : 0;
    audioQualityRef.current.frames += 1;
    audioQualityRef.current.peak = Math.max(audioQualityRef.current.peak, level);
    onSpectrum(bands);
  }, [onSpectrum]);

  const clear = useCallback(() => {
    forcedModeRef.current = null;
    voiceContextRef.current = null;
    targetRef.current = null;
    setCaptureRoute(null);
    audioQualityRef.current = { ...EMPTY_QUALITY };
  }, []);

  const begin = useCallback((context: CanvasVoiceContext, forcedMode: VoiceMode | null) => {
    audioQualityRef.current = { frames: 0, peak: 0, startedAt: performance.now() };
    sendNowRef.current = false;
    forcedModeRef.current = forcedMode;
    voiceContextRef.current = context;
    const focus = context.focus;
    targetRef.current = focus ? { id: focus.nodeId, name: focus.name } : null;
    // Published before the mic actually opens: `starting` is already visible in the bar, and its
    // Composer Target must not name one target and then flip to another.
    setCaptureRoute({ context, forcedMode });
  }, []);

  const markSendNow = useCallback(() => {
    sendNowRef.current = true;
  }, []);

  const takeAudioQuality = useCallback(() => {
    const quality = audioQualityRef.current;
    audioQualityRef.current = { ...EMPTY_QUALITY };
    return quality;
  }, []);

  const dropRoute = useCallback(() => {
    forcedModeRef.current = null;
    voiceContextRef.current = null;
    setCaptureRoute(null);
  }, []);

  const take = useCallback((): CaptureSnapshot => {
    const snapshot: CaptureSnapshot = {
      forcedMode: forcedModeRef.current,
      voiceContext: voiceContextRef.current,
      target: voiceContextRef.current ? targetRef.current : undefined,
      sendNow: sendNowRef.current,
    };
    sendNowRef.current = false;
    forcedModeRef.current = null;
    voiceContextRef.current = null;
    targetRef.current = null;
    setCaptureRoute(null);
    return snapshot;
  }, []);

  return { captureRoute, handleSpectrum, begin, markSendNow, takeAudioQuality, dropRoute, take, clear };
}
