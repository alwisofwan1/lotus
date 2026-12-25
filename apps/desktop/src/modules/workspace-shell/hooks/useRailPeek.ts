import { useCallback, useEffect, useRef, useState } from "react";

/** How long the pointer rests on the window's left edge before the rail peeks out. */
export const RAIL_PEEK_EDGE_DWELL_MS = 40;
/** The same from the chrome's rail button: aiming at it is already a stronger signal. */
export const RAIL_PEEK_BUTTON_DWELL_MS = 60;
/** How long the pointer may be away before the peeking rail goes back. */
export const RAIL_PEEK_GRACE_MS = 140;
/** `--ws-rail-peek-out-ms` in `workspace-shell.css`: the rail is gone once this has run. */
export const RAIL_PEEK_LEAVE_MS = 180;

/** A popup the rail may have opened (its pane and thread menus portal to the body). */
const MENU = '[role="menu"], [role="listbox"]';

type Checkable = Element & { checkVisibility?: (options: Record<string, boolean>) => boolean };

/**
 * A menu someone can see. Code mode stays mounted under Chat (and both under a panel), inert and
 * at opacity 0, and a menu left in it must not hold the rail open for good.
 */
function menuOnScreen(): boolean {
  return Array.from(document.querySelectorAll(MENU)).some((node) => {
    if (node.closest("[inert]")) return false;
    const check = (node as Checkable).checkVisibility;
    if (check && !check.call(node, { opacityProperty: true, visibilityProperty: true })) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  });
}

/** The peeking rail's slot: only the showing mode marks its slot `data-rail-peek`. */
function peekSurface(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-rail-peek]");
}

/** `open` while the rail floats over the work; `leaving` while it fades back out. */
export type RailPeekState = "open" | "leaving";

export interface PointerZone {
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}

export interface RailPeek {
  state: RailPeekState | null;
  /** The thin strip on the window's left edge. */
  edge: PointerZone;
  /** The chrome's rail button: resting on it peeks too. */
  button: PointerZone;
  /** The peeking rail itself: being inside it keeps it out. */
  surface: PointerZone;
  /** Closes at once, with no grace. */
  dismiss: () => void;
}

/**
 * Whether the hidden rail floats out over the work — Dia's sidebar, for a rail the user hid.
 *
 * Resting the pointer on the left edge (or on the rail button) brings it out; leaving it for
 * `RAIL_PEEK_GRACE_MS` sends it back. It floats rather than pushes, so no terminal refits.
 *
 * Two things hold it open while the pointer is away, because both lead the pointer outside the
 * rail on purpose: a search typed into its field, and a menu on screen (menus portal to the body).
 * Esc and a click outside still close it then.
 */
export function useRailPeek(enabled: boolean): RailPeek {
  const [state, setState] = useState<RailPeekState | null>(null);
  const dwell = useRef<number | undefined>(undefined);
  const grace = useRef<number | undefined>(undefined);
  const inside = useRef(false);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const clearTimers = useCallback(() => {
    window.clearTimeout(dwell.current);
    window.clearTimeout(grace.current);
    dwell.current = undefined;
    grace.current = undefined;
  }, []);

  const close = useCallback(() => {
    clearTimers();
    inside.current = false;
    setState((current) => (current === "open" ? "leaving" : current));
  }, [clearTimers]);

  const dismiss = useCallback(() => {
    clearTimers();
    inside.current = false;
    setState(null);
  }, [clearTimers]);

  const open = useCallback(
    (delay: number) => {
      window.clearTimeout(grace.current);
      grace.current = undefined;
      inside.current = true;
      // Still sliding away: turn it round now; the transition reverses from where it is.
      if (stateRef.current === "leaving") {
        setState("open");
        return;
      }
      if (dwell.current !== undefined) return;
      dwell.current = window.setTimeout(() => {
        dwell.current = undefined;
        setState("open");
      }, delay);
    },
    [],
  );

  const busy = useCallback(() => {
    const surface = peekSurface();
    const focused = document.activeElement;
    // A search in progress, not a field merely clicked: an empty one lets the rail go.
    const typing = !!surface && focused instanceof HTMLInputElement && surface.contains(focused) && focused.value !== "";
    return typing || menuOnScreen();
  }, []);

  const leave = useCallback(() => {
    inside.current = false;
    window.clearTimeout(dwell.current);
    dwell.current = undefined;
    window.clearTimeout(grace.current);
    const check = () => {
      if (inside.current) return;
      if (busy()) {
        grace.current = window.setTimeout(check, RAIL_PEEK_GRACE_MS);
        return;
      }
      close();
    };
    grace.current = window.setTimeout(check, RAIL_PEEK_GRACE_MS);
  }, [busy, close]);

  // Not hidden any more (pinned with ⌘B, or the mode went away): nothing to peek. Adjusted
  // during render, as useRailPresence does; the effect only drops timers still pending.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    if (!enabled) setState(null);
  }
  useEffect(() => {
    if (enabled) return;
    clearTimers();
    inside.current = false;
  }, [enabled, clearTimers]);

  useEffect(() => {
    if (state !== "leaving") return;
    const timer = window.setTimeout(() => setState(null), RAIL_PEEK_LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (state !== "open") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (peekSurface()?.contains(target)) return;
      // A menu the rail opened: its click is part of using the rail.
      if (target instanceof Element && target.closest(MENU)) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
    };
  }, [state, close]);

  useEffect(() => clearTimers, [clearTimers]);

  const edge = { onPointerEnter: () => open(RAIL_PEEK_EDGE_DWELL_MS), onPointerLeave: leave };
  const button = { onPointerEnter: () => open(RAIL_PEEK_BUTTON_DWELL_MS), onPointerLeave: leave };
  const surface = {
    onPointerEnter: () => {
      inside.current = true;
      window.clearTimeout(grace.current);
      grace.current = undefined;
      // Back in while it fades out: bring it straight back.
      setState((current) => (current === "leaving" ? "open" : current));
    },
    onPointerLeave: leave,
  };

  return { state: enabled ? state : null, edge, button, surface, dismiss };
}

/**
 * What the mode's rail slot carries: the docked states from `useRailPresence`, or — hidden — the
 * peek. A peeking rail is reachable (no `inert`) and says it covers the work, so a native
 * browser under it parks instead of drawing over it (`useCovered` in BrowserSurface).
 */
export function railSlotProps(presence: string | null, peek: RailPeek | null | undefined) {
  const peeking = presence ? null : (peek?.state ?? null);
  const hidden = !presence && !peeking;
  return {
    "data-rail": presence ?? (peeking ? "peek" : "hidden"),
    "data-rail-peek": peeking ?? undefined,
    "data-covers-browser": peeking === "open" ? "" : undefined,
    inert: hidden ? true : undefined,
    "aria-hidden": hidden ? true : undefined,
    ...(presence || !peek ? {} : peek.surface),
  };
}
