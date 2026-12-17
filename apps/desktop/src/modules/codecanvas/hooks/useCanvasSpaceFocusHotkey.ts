"use client";
import { useMemo, type RefObject } from "react";
import type { Node } from "@xyflow/react";
import { canvasActiveFrameStore, resolveActiveFrameId } from "../services/canvas-active-frame";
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

/** A menu or dialog is open: ⌘↵ is its confirm key, never a camera move behind it. */
function overlayOpen(): boolean {
  return Boolean(document.querySelector('[role="menu"], [role="dialog"]'));
}

/**
 * ⌘↵ (Ctrl+Enter off macOS) toggles Space Focus on the active Space. Registered through the canvas
 * hotkey registry (`toggle-space-focus`), so the focus gate there decides which surfaces keep the
 * chord: a text field always, a terminal off macOS. Leaving goes through `canvasSpaceFocusStore.exit()`, the one exit Esc and the Top Bar use too.
 */
export function useCanvasSpaceFocusHotkey(depsRef: RefObject<SpaceFocusHotkeyDeps>): void {
  useCanvasHotkeys({
    "toggle-space-focus": () => {
      if (overlayOpen()) return;
      const d = depsRef.current;
      const focus = canvasSpaceFocusStore.get();
      if (focus.frameId && focus.canvasKey === d.canvasKey) {
        canvasSpaceFocusStore.exit();
        return;
      }
      const frameId = resolveActiveFrameId(d.nodesRef.current, canvasActiveFrameStore.get(d.canvasKey));
      if (frameId) canvasSpaceFocusStore.request(frameId);
    },
  });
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
