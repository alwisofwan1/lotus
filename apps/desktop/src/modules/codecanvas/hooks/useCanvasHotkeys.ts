"use client";
import { useEffect, useRef } from "react";
import { focusedSurfaceOwnsChord } from "@/lib/hotkeys/platform-chords";
import { isCodeEditorKeyTarget, isEditableCanvasKeyTarget, isEditorWidgetOpen, isTerminalKeyTarget } from "../services/canvas-keyboard-guard";
import {
  createModifierOnlyHotkeyTracker,
  isCanvasHotkeyRecordingActive,
  isGlobalCanvasHotkeyCommand,
  modifierOnlyChordForEvent,
  canvasChordForEvent,
  resolveHotkeyCommandFromChord,
  shouldDispatchCanvasHotkeyCommand,
  type CanvasHotkeyCommandId,
} from "../services/canvas-hotkeys";
import { getCanvasHotkeyOverrides } from "./useCanvasHotkeySettings";
import { markEscapeHandled } from "../services/canvas-escape-layer";

export type CanvasHotkeyHandlers = Partial<Record<CanvasHotkeyCommandId, () => void>>;

/**
 * Single window-level dispatcher for canvas-layer hotkeys. Resolves ordinary chords on keydown and
 * standalone modifiers on keyup against the user's live overrides, applies the command-aware focus
 * gate, then invokes the matching handler. Commands without a handler are ignored.
 */
export function useCanvasHotkeys(handlers: CanvasHotkeyHandlers): void {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    const modifierTracker = createModifierOnlyHotkeyTracker();
    const dispatchChord = (chord: string, event: KeyboardEvent) => {
      const command = resolveHotkeyCommandFromChord(chord, getCanvasHotkeyOverrides());
      if (!command) return;
      const handler = handlersRef.current[command];
      if (!handler) return;
      // A field that cancels on Escape gets the key itself: the blur below would save its draft.
      if (command === "exit-layer" && event.target instanceof Element && event.target.closest("[data-own-escape]")) {
        markEscapeHandled(event);
        return;
      }
      const codeEditor = isCodeEditorKeyTarget(event.target);
      const target = {
        editable: isEditableCanvasKeyTarget(event.target),
        terminal: isTerminalKeyTarget(event.target),
        codeEditor,
        editorWidgetOpen: codeEditor && isEditorWidgetOpen(),
        surfaceOwnsChord: focusedSurfaceOwnsChord(event),
      };
      if (!shouldDispatchCanvasHotkeyCommand(command, chord, target)) return;
      event.preventDefault();
      // xterm sends a Tab to the agent for Ctrl+Tab and never looks at `defaultPrevented`.
      if (isGlobalCanvasHotkeyCommand(command) || command === "previous-project") event.stopPropagation();
      // Leaving a text control (a note being edited, a rename field) is the one layer this Escape
      // closes. Without the mark the same key went on to Space Focus, which took the user out to
      // the Overview while they only meant to stop typing.
      if (command === "exit-layer" && target.editable && !target.terminal) markEscapeHandled(event);
      handler();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isCanvasHotkeyRecordingActive()) {
        modifierTracker.reset();
        return;
      }
      modifierTracker.keyDown(event);
      if (modifierOnlyChordForEvent(event)) return;
      dispatchChord(canvasChordForEvent(event, getCanvasHotkeyOverrides()), event);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (isCanvasHotkeyRecordingActive()) {
        modifierTracker.reset();
        return;
      }
      const chord = modifierTracker.keyUp(event);
      if (chord) dispatchChord(chord, event);
    };
    const onBlur = () => modifierTracker.reset();
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    window.addEventListener("blur", onBlur);
    return () => {
      modifierTracker.reset();
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp, { capture: true });
      window.removeEventListener("blur", onBlur);
    };
  }, []);
}
