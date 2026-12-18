import { suggestionText, type FrameSuggestion } from "./canvas-frame-suggestion";

/**
 * The one Notice Lane above the prompt (mockups/canvas-frames-dock-redesign.html, decision 9): the
 * membership toast with its Undo, a refused-create notice, and the Space Suggestion used to share the
 * same bottom-centre spot as three components and could stack. Now one line shows at a time.
 */
export interface SpaceNotice {
  /** Stable per message, so the lane re-runs its entrance when the message changes. */
  key: string;
  text: string;
  /** "status" announces (role=status); "suggestion" is an offer the user may ignore (role=note). */
  kind: "status" | "suggestion";
  action?: { label: string; run: () => void };
  /** A second action after the first (a pane moved to another Space: "Go there"). */
  secondary?: { label: string; run: () => void };
  onDismiss?: () => void;
}

interface Input {
  toast: { text: string; notice?: boolean; go?: () => void } | null;
  onUndo: () => void;
  suggestion: FrameSuggestion | null;
  onAcceptSuggestion: () => void;
  onDismissSuggestion: (key: string) => void;
}

/** What the lane shows: the latest feedback on something the user just did wins over an offer. */
export function pickSpaceNotice({ toast, onUndo, suggestion, onAcceptSuggestion, onDismissSuggestion }: Input): SpaceNotice | null {
  if (toast) {
    return {
      key: `toast:${toast.text}`,
      text: toast.text,
      kind: "status",
      action: toast.notice ? undefined : { label: "Undo", run: onUndo },
      ...(toast.go ? { secondary: { label: "Go there", run: toast.go } } : {}),
    };
  }
  if (suggestion) {
    return {
      key: `suggestion:${suggestion.key}`,
      text: suggestionText(suggestion),
      kind: "suggestion",
      action: { label: "Jadikan Space", run: onAcceptSuggestion },
      onDismiss: () => onDismissSuggestion(suggestion.key),
    };
  }
  return null;
}
