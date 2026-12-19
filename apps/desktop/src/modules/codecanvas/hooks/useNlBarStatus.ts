"use client";
import { useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { Node } from "@xyflow/react";
import { agentStatusRegistry } from "../services/agent-status-registry";
import { noteSelectionRegistry } from "../services/voice/note-selection-registry";
import type { CanvasProjectRef } from "../services/canvas-nl-command";
import type { CanvasTurnVoiceController } from "../services/voice/use-canvas-turn-voice-controller";
import { buildNlHintPhrases } from "../services/nl-hint-phrases";
import { useNlHintRotator } from "../services/voice/use-nl-hint-rotator";
import { useAgentRosterKey } from "./useAgentRosterKey";

/** How long a result/feedback lingers in the input placeholder before the bar resets to its prompt. */
const TRACE_DISMISS_MS = 4_500;

export type NlBarTrace = { text: string; tone: "ok" | "error" };

/**
 * The bar's last result/feedback. Auto-dismisses after a few seconds so the bar returns to its clean
 * resting state instead of holding the last message forever. Live states (recording/transcribing)
 * aren't traces.
 */
export function useNlTrace(): [NlBarTrace | null, Dispatch<SetStateAction<NlBarTrace | null>>] {
  const [trace, setTrace] = useState<NlBarTrace | null>(null);
  useEffect(() => {
    if (!trace) return;
    const t = window.setTimeout(() => setTrace(null), TRACE_DISMISS_MS);
    return () => window.clearTimeout(t);
  }, [trace]);
  return [trace, setTrace];
}

interface StatusOptions {
  trace: NlBarTrace | null;
  busy: boolean;
  progress: string | null | undefined;
  typedSending: boolean;
  /** Where the typed send in flight is going (the Composer Target label at Enter). */
  sendingTo: string | null;
  voiceRow: boolean;
  heldPrompt: CanvasTurnVoiceController["heldPrompt"];
  recording: boolean;
  transcribing: boolean;
  // Hint rotation inputs.
  nodes: Node[];
  projectRefs: CanvasProjectRef[] | undefined;
  activeProjectId: string | undefined;
  focused: boolean;
  text: string;
  dialogOpen: boolean;
  liveActive: boolean;
}

export interface NlBarStatus {
  isError: boolean;
  heldPromptNote: string | null;
  placeholder: string;
  placeholderTone: "live" | "think" | "ok" | "error" | undefined;
  /** The hint slot the rotator writes into directly. */
  hintSlotRef: RefObject<HTMLSpanElement | null>;
}

/**
 * The one line the bar says: a status (thinking, sending, a held prompt, a result) or, when it has
 * nothing to report, the rotating hint built from this board.
 */
export function useNlBarStatus({
  trace,
  busy,
  progress,
  typedSending,
  sendingTo,
  voiceRow,
  heldPrompt,
  recording,
  transcribing,
  nodes,
  projectRefs,
  activeProjectId,
  focused,
  text,
  dialogOpen,
  liveActive,
}: StatusOptions): NlBarStatus {
  // The hint slot the rotator writes into directly. Deliberately a ref, not state: the rotation is a
  // DOM write on a 4.5s timer and must never re-render a bar that repaints at 60fps during capture.
  const hintSlotRef = useRef<HTMLSpanElement>(null);
  // Errors get a dedicated alert; everything else (live states, ok results) rides in the
  // hint line, shown only while the field is empty.
  const isError = trace?.tone === "error";
  // A Held Prompt owns the empty bar's line: that is when Enter and Escape act on it.
  const heldPromptNote = heldPrompt ? `In ${heldPrompt.name}'s prompt · Enter to send · Esc to clear` : null;
  // The one status the bar has to say right now, or null when it has nothing to report. Split out
  // from `placeholder` so the hint rotator can tell "a status owns the line" from "idle" — when this
  // is non-null the rotation must stop and hand the line over.
  // The listening row carries its own live copy; the hint line has nothing to add while it shows.
  const statusText = busy
    ? (progress ?? "Thinking…")
    : typedSending && sendingTo && sendingTo !== "Lotus"
      ? `Sending to ${sendingTo}…`
      : voiceRow
      ? null
      : heldPromptNote
          ? heldPromptNote
          : trace && !isError
            ? trace.text
            : null;
  // The textarea keeps a real `placeholder` attribute for assistive tech even though CSS paints it
  // transparent — the visible copy is the hint layer, which can animate (a ::placeholder cannot).
  const placeholder = statusText ?? "Ask or command…";
  const placeholderTone = recording
    ? "live"
    : busy
      ? "think"
      : !transcribing && trace && !isError
        ? trace.tone
        : undefined;

  // The rotating hint (replaces the constant "Ask or command…"): phrases are built from THIS board —
  // the agents on it, whether one is running, a live note selection, the other open projects — so the
  // bar teaches its own grammar with the user's own names instead of a generic string.
  const rosterKey = useAgentRosterKey();
  const hintPhrases = useMemo(() => {
    return buildNlHintPhrases({
      agentNames: agentStatusRegistry.list().map((a) => a.name),
      nodeCount: nodes.length,
      // Same rule the Canvas Voice Context uses for a `transform` outcome — a selected note with a
      // live, non-empty selection. Keeping the two in step is what stops the bar suggesting
      // "rewrite this shorter" when nothing is actually selected.
      hasNoteSelection: nodes.some(
        (n) => n.selected && n.type === "note" && noteSelectionRegistry.selectedText(n.id).length > 0,
      ),
      otherProjectNames: (projectRefs ?? [])
        .filter((p) => p.id !== activeProjectId)
        .map((p) => p.name),
    });
  }, [nodes, projectRefs, activeProjectId, rosterKey]);
  useNlHintRotator({
    slotRef: hintSlotRef,
    phrases: hintPhrases,
    // A status owns the line outright — nothing rotates underneath it.
    pinned: statusText,
    // Freeze whenever the user has the floor or a dialog is up. The rotator additionally stops itself
    // when the window is hidden.
    suspended: focused || text.length > 0 || dialogOpen || liveActive || voiceRow,
  });

  return { isError, heldPromptNote, placeholder, placeholderTone, hintSlotRef };
}
