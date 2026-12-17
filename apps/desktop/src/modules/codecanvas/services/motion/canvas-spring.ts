/**
 * Springs for canvas motion, played by the compositor.
 *
 * A damped spring is simulated ONCE and sampled into a CSS `linear()` easing, so a Web Animation (or a CSS
 * transition) plays it with no JavaScript per frame. That is what lets a Space re-tile or a chip settle feel
 * physical ("lentur") without a rAF loop competing with terminals for the main thread.
 *
 * Engines without `linear()` get {@link SPRING_FALLBACK_EASING}, an ease-out that lands in the same time.
 */

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
}

export interface SpringEasing {
  /** A CSS easing: `linear(0, …, 1)`, or the fallback when the engine has no `linear()`. */
  easing: string;
  /** How long the spring takes to settle, in ms. Use it as the animation duration. */
  ms: number;
}

/** The Space Focus spring: settles in ~0.5 s with a small, quiet overshoot. */
export const SPACE_SPRING: SpringConfig = { stiffness: 360, damping: 32, mass: 1 };

export const SPRING_FALLBACK_EASING = "cubic-bezier(0.22, 1, 0.36, 1)";

const STEP_S = 1 / 240;
const MAX_S = 2;
const SAMPLES = 48;

/** The spring's position over time from 0 towards 1, until it is at rest (or {@link MAX_S} passed). */
export function simulateSpring({ stiffness, damping, mass }: SpringConfig): number[] {
  const out: number[] = [];
  let x = 0;
  let v = 0;
  for (let t = 0; t < MAX_S; t += STEP_S) {
    const a = (-stiffness * (x - 1) - damping * v) / mass;
    v += a * STEP_S;
    x += v * STEP_S;
    out.push(x);
    if (Math.abs(1 - x) < 0.0005 && Math.abs(v) < 0.005) break;
  }
  return out;
}

/** The spring as a `linear()` easing with {@link SAMPLES} evenly spaced stops, and its duration. */
export function springLinearEasing(config: SpringConfig = SPACE_SPRING): SpringEasing {
  const path = simulateSpring(config);
  const stops: string[] = ["0"];
  const step = (path.length - 1) / SAMPLES;
  for (let i = 1; i < SAMPLES; i++) stops.push(path[Math.round(i * step)].toFixed(4));
  stops.push("1");
  return { easing: `linear(${stops.join(", ")})`, ms: Math.round(path.length * STEP_S * 1000) };
}

let cached: { config: SpringConfig; value: SpringEasing } | null = null;

/** {@link springLinearEasing} for this engine: falls back to an ease-out where `linear()` is unknown. Cached. */
export function springEasing(config: SpringConfig = SPACE_SPRING): SpringEasing {
  if (cached?.config === config) return cached.value;
  const spring = springLinearEasing(config);
  const value = supportsLinearEasing() ? spring : { easing: SPRING_FALLBACK_EASING, ms: spring.ms };
  cached = { config, value };
  return value;
}

function supportsLinearEasing(): boolean {
  return typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("animation-timing-function", "linear(0, 1)");
}
