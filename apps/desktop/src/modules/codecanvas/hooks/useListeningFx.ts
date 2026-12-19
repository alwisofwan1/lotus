"use client";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { computeLevel, SPECTRUM_BAND_COUNT, spectrumToConicGradient, stepOnsetPulse } from "@/modules/voice-core/spectrum-visual";

/**
 * Throttle for the per-frame writes. The sampler ticks at the display's frame rate (up to 60/120Hz),
 * but rebuilding the conic-gradient string + WebKit recomputing its nested oklab color-mix stops
 * every frame is the single heaviest sustained main-thread cost while the mic is open — including
 * the silent gap before push-to-talk is stopped. 30fps looks identical for a shimmer and roughly
 * halves that cost. The waveform's band vars ride the same tick: a bar moving at 30fps reads the same.
 */
export const LISTENING_FX_MIN_INTERVAL_MS = 33;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export interface ListeningFx {
  /** The listening-border FX layer: `--nl-spectrum`, `--nl-level`, `--nl-onset`. */
  fxRef: RefObject<HTMLDivElement | null>;
  /** The input row: the shared waveform reads `--voice-band-<n>` from it (composer-voice-parts › VoiceWave). */
  inputRowRef: RefObject<HTMLDivElement | null>;
  /** One spectrum frame from the mic sampler. */
  onSpectrum: (bands: number[]) => void;
  /** Back to the resting drift: a stale last frame must not freeze the border mid-shimmer. */
  reset: () => void;
}

/** Reduced-motion preference, read once and kept current by a change listener, never per frame. */
function useReducedMotionRef(): RefObject<boolean> {
  const reduced = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    reduced.current = query.matches;
    const onChange = (event: MediaQueryListEvent) => {
      reduced.current = event.matches;
    };
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

/**
 * The command bar's listening-border FX. Live spectrum frames are written as CSS custom properties
 * (never React state) so the border repaints without re-rendering the whole bar. The gradient is
 * spatially anchored at the mic (spectrumToConicGradient's default anchorDeg) rather than rotating —
 * all perceived motion comes from the live band/level/onset values changing, so the effect always
 * reads as "reacting to your voice" instead of animating on its own.
 */
export function useListeningFx(): ListeningFx {
  const fxRef = useRef<HTMLDivElement>(null);
  const inputRowRef = useRef<HTMLDivElement>(null);
  // Per-frame envelope state for the onset "kick" — a ref, not state: it updates at the sampler's
  // frame rate and must never trigger a re-render.
  const onsetStateRef = useRef<{ time: number; level: number; pulse: number } | null>(null);
  const lastWriteRef = useRef(Number.NEGATIVE_INFINITY);
  const reducedMotion = useReducedMotionRef();

  const onSpectrum = useCallback((bands: number[]) => {
    const now = performance.now();
    // Throttle ONLY the costly writes (gradient rebuild, the band vars). Level + onset are cheap
    // scalar writes and stay per-frame so the pulse envelope is smooth.
    if (now - lastWriteRef.current >= LISTENING_FX_MIN_INTERVAL_MS) {
      lastWriteRef.current = now;
      // Square-rooted, as Code writes them: speech rarely fills a band, and a linear bar barely
      // leaves the floor at conversational volume.
      const row = inputRowRef.current;
      bands.forEach((value, band) => row?.style.setProperty(`--voice-band-${band}`, Math.sqrt(value).toFixed(3)));
      fxRef.current?.style.setProperty("--nl-spectrum", spectrumToConicGradient(bands));
    }
    const el = fxRef.current;
    if (!el) return;
    const level = computeLevel(bands);
    el.style.setProperty("--nl-level", level.toFixed(3));
    if (reducedMotion.current) {
      el.style.setProperty("--nl-onset", "0");
      return;
    }
    const prev = onsetStateRef.current;
    const dt = prev ? now - prev.time : 0;
    const pulse = stepOnsetPulse(prev?.pulse ?? 0, level - (prev?.level ?? level), dt);
    onsetStateRef.current = { time: now, level, pulse };
    el.style.setProperty("--nl-onset", pulse.toFixed(3));
  }, [reducedMotion]);

  const reset = useCallback(() => {
    for (let band = 0; band < SPECTRUM_BAND_COUNT; band++) inputRowRef.current?.style.removeProperty(`--voice-band-${band}`);
    const el = fxRef.current;
    el?.style.removeProperty("--nl-spectrum");
    el?.style.removeProperty("--nl-level");
    el?.style.removeProperty("--nl-onset");
    onsetStateRef.current = null; // a fresh capture must not inherit the previous one's onset/level
    lastWriteRef.current = Number.NEGATIVE_INFINITY; // and its first frame draws at once
  }, []);

  return { fxRef, inputRowRef, onSpectrum, reset };
}

/** Reset the FX the moment capture ends. CSS also gates the spectrum on data-voice=recording. */
export function useListeningFxReset(fx: ListeningFx, recording: boolean): void {
  const { reset } = fx;
  useEffect(() => {
    if (!recording) reset();
  }, [recording, reset]);
}
