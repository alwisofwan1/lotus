"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useElementSize } from "@/modules/workspace-shell/hooks/useElementSize";
import { commandBarFocusRegistry } from "../services/command-bar-focus-registry";

/** Max NL input height before it scrolls internally — keeps a long dictation from growing the bar off-screen. */
const NL_INPUT_MAX_HEIGHT_PX = 160;

/** Above this measured input height the bar is multiline — controls bottom-pin instead of centering. */
const NL_INPUT_SINGLE_LINE_PX = 30;

export interface NlInputField {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Callback ref for the textarea: keeps `inputRef` and the width measurement in step. */
  setInput: (element: HTMLTextAreaElement | null) => void;
  inputWidth: number;
  /** The listening row that takes the caret while the field steps aside. */
  liveRowRef: RefObject<HTMLParagraphElement | null>;
  /** Set when the caret should land in the field once it is mounted again. */
  focusPendingRef: RefObject<boolean>;
  /** Focus the field now, or as soon as it is mounted again. */
  focusInput: () => void;
}

/** The command bar's textarea: its refs, its width, and the "/" type-to-focus registration. */
export function useNlInputField(): NlInputField {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // A resize re-wraps the text, so the auto-size below re-measures on a width change too.
  const [measureInput, { width: inputWidth }] = useElementSize<HTMLTextAreaElement>();
  const setInput = useCallback(
    (element: HTMLTextAreaElement | null) => {
      inputRef.current = element;
      measureInput(element);
    },
    [measureInput],
  );
  // Bridge for the "/" "type-to-focus" hotkey (plans/nl-type-to-focus): the dispatcher lives
  // in CanvasPage, several components away, so register a focus function the registry can call.
  // No refusal logic needed here — while live voice is active the textarea below isn't rendered at
  // all (inputRef.current is null) and while busy it's disabled, so `.focus()` on either target
  // already no-ops; the registry itself turns that no-op into an honest `false`.
  useEffect(() => commandBarFocusRegistry.register(() => inputRef.current?.focus()), []);
  // Spoken text placed in the bar asks for the caret, but the field is only mounted again once the
  // listening row steps aside. The request waits for it.
  const focusPendingRef = useRef(false);
  const focusInput = useCallback(() => {
    if (inputRef.current) inputRef.current.focus();
    else focusPendingRef.current = true;
  }, []);
  const liveRowRef = useRef<HTMLParagraphElement>(null);
  return { inputRef, setInput, inputWidth, liveRowRef, focusPendingRef, focusInput };
}

/**
 * Hands the caret between the field and the listening row, and grows the field with its content.
 * Returns whether the field is multiline.
 */
export function useNlInputAutosize(
  field: NlInputField,
  { voiceRow, focused, text }: { voiceRow: boolean; focused: boolean; text: string },
): boolean {
  const { inputRef, liveRowRef, focusPendingRef, inputWidth } = field;
  const [inputMultiline, setInputMultiline] = useState(false);
  // The field leaves while the row shows. If it had the caret, the row takes it — or the engaged bar
  // (`:focus-within`) would fall back to its resting look mid-sentence — and hands it back after.
  useLayoutEffect(() => {
    if (!voiceRow || !focused) return;
    liveRowRef.current?.focus();
    focusPendingRef.current = true;
    // `focused` is read, not followed: only the moment the row appears matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceRow]);

  // Grow the input with its content (single line → multiline), capped so a long dictation scrolls
  // inside the bar instead of pushing it off-screen. Portable auto-size (WKWebView lacks field-sizing).
  // Also flag multiline so the row can bottom-pin its controls while staying centered on one line.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const next = Math.min(el.scrollHeight, NL_INPUT_MAX_HEIGHT_PX);
    el.style.height = `${next}px`;
    setInputMultiline(el.scrollHeight > NL_INPUT_SINGLE_LINE_PX);
    if (focusPendingRef.current) {
      focusPendingRef.current = false;
      el.focus();
    }
  }, [text, voiceRow, inputWidth, inputRef, focusPendingRef]);
  return inputMultiline;
}
