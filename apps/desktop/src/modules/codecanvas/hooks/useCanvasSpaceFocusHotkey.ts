"use client";
import { useMemo, type RefObject } from "react";
import type { Node } from "@xyflow/react";
import { canvasActiveFrameStore, resolveActiveFrameId } from "../services/canvas-active-frame";
import { canvasFrameOverviewStore } from "../services/canvas-frame-overview-store";
import { canvasOverlayOpen as overlayOpen } from "../services/canvas-open-overlay";
import { formatShortcut } from "@/lib/hotkeys/format-shortcut";
import { readPlatformString } from "@/lib/platform";
import { effectiveBindings, formatChord, UNBOUND_CHORD } from "../services/canvas-hotkeys";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";
import { useCanvasHotkeyOverrides } from "./useCanvasHotkeySettings";
import { useCanvasHotkeys } from "./useCanvasHotkeys";

interface SpaceFocusHotkeyDeps {
  canvasKey: string;
  nodesRef: RefObject<Node[]>;
}

/**
 * Two levels, Space and Overview. ⌘↵ (Ctrl+Enter off macOS) enters the active Space from the board,
 * and in a Space or the Overview goes to the other level; ⌃0 (`toggle-overview`) always toggles the
 * Overview. Registered through the canvas hotkey registry, so the focus gate there decides which
 * surfaces keep the chord: a text field always, a terminal off macOS.
 */
export function useCanvasSpaceFocusHotkey(depsRef: RefObject<SpaceFocusHotkeyDeps>): void {
  useCanvasHotkeys({
    "toggle-space-focus": () => {
      if (overlayOpen()) return;
      const d = depsRef.current;
      const focus = canvasSpaceFocusStore.get();
      if ((focus.frameId && focus.canvasKey === d.canvasKey) || canvasFrameOverviewStore.get().active) {
        if (!canvasFrameOverviewStore.requestToggle()) canvasSpaceFocusStore.exit();
        return;
      }
      const frameId = resolveActiveFrameId(d.nodesRef.current, canvasActiveFrameStore.get(d.canvasKey));
      if (frameId) canvasSpaceFocusStore.request(frameId);
    },
    "toggle-overview": () => {
      if (!overlayOpen()) canvasFrameOverviewStore.requestToggle();
    },
  });
}

/** The Overview button's chord as the user has it bound ("⌃0", "Alt+0"), or undefined when unbound. */
export function useOverviewChord(): string | undefined {
  const { overrides } = useCanvasHotkeyOverrides();
  return useMemo(() => {
    const chord = effectiveBindings(overrides)["toggle-overview"];
    return chord === UNBOUND_CHORD ? undefined : formatShortcut(formatChord(chord, "mac").join(""), readPlatformString());
  }, [overrides]);
}

/** The Focus button's tooltip, naming the chord as the user has it bound ("⌘↵", "Ctrl+↵"). */
export function spaceFocusButtonTitle(chord: string, platform: string = readPlatformString()): string {
  const tail = ": it fills the window (Esc returns to the board)";
  if (chord === UNBOUND_CHORD) return `Focus this Space${tail}`;
  // Mac glyphs first ("⌘↵"), then the platform's own spelling ("Ctrl+Enter" off macOS).
  const keys = formatShortcut(formatChord(chord, "mac").join(""), platform);
  return `Focus this Space (${keys})${tail}`;
}

export function useSpaceFocusButtonTitle(): string {
  const { overrides } = useCanvasHotkeyOverrides();
  return useMemo(
    () => spaceFocusButtonTitle(effectiveBindings(overrides)["toggle-space-focus"]),
    [overrides],
  );
}
