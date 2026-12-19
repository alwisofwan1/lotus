"use client";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Node } from "@xyflow/react";
import { getVoiceInputSettings } from "../../hooks/useVoiceInputSettings";
import { agentStatusRegistry } from "../agent-status-registry";
import type { SpeechGate } from "@/modules/voice-core/speech-gate";
import type { VoiceLiveTools, VoiceTurnTarget } from "@/modules/voice-core/voice-adapter";
import type { CanvasNlSubmitOptions } from "./use-canvas-nl-command-controller";
import {
  createCanvasVoiceAdapter,
  type CanvasVoiceAdapter,
  type DictationDispatchOptions,
  type DictationDispatchResult,
} from "./canvas-voice-adapter";
import type { useCanvasHeldPrompt } from "./use-canvas-held-prompt";

/**
 * The Canvas Voice Adapter every typed and spoken turn is delivered through, wired to the bar and
 * the canvas routes, plus "kept for": the node a turn kept in the bar was spoken to, so the next
 * typed Enter goes there (ADR-0064).
 */

type Trace = { text: string; tone: "ok" | "error" };

export interface CanvasTurnAdapterOptions {
  nodes: Node[];
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  focusInput: () => void;
  setTrace: (trace: Trace) => void;
  speechGate: SpeechGate;
  heldPrompt: Pick<ReturnType<typeof useCanvasHeldPrompt>, "join" | "place">;
  hasCommandVerb: (query: string) => boolean;
  submitQuery: (query: string, options?: CanvasNlSubmitOptions) => Promise<boolean>;
  dispatchDictation: (
    agentId: string,
    agentName: string,
    text: string,
    opts: DictationDispatchOptions,
  ) => Promise<DictationDispatchResult>;
  insertTerminalDictation?: (nodeId: string, text: string) => boolean;
  submitTerminal?: (
    nodeId: string,
    nodeName: string,
    text: string,
    options?: { signal?: AbortSignal },
  ) => Promise<boolean | void> | boolean | void;
  runTransform: (nodeId: string, instruction: string, selection: string, signal?: AbortSignal) => Promise<boolean | void>;
  liveTools?: VoiceLiveTools;
}

export interface CanvasTurnAdapter {
  adapter: CanvasVoiceAdapter;
  /** For the bar to draw: its Composer Target names this node while the text waits. */
  keptFor: VoiceTurnTarget | null;
  keptForRef: { current: VoiceTurnTarget | null };
  keepFor: (target: VoiceTurnTarget | null) => void;
}

export function useCanvasTurnAdapter({
  nodes,
  text,
  setText,
  focusInput,
  setTrace,
  speechGate,
  heldPrompt,
  hasCommandVerb,
  submitQuery,
  dispatchDictation,
  insertTerminalDictation,
  submitTerminal,
  runTransform,
  liveTools,
}: CanvasTurnAdapterOptions): CanvasTurnAdapter {
  const textRef = useRef(text);
  /** The node a turn kept in the bar was spoken to: the next typed Enter goes there (ADR-0064). */
  const keptForRef = useRef<VoiceTurnTarget | null>(null);
  // The same, for the bar to draw: its Composer Target names this node while the text waits.
  const [keptFor, setKeptFor] = useState<VoiceTurnTarget | null>(null);
  const keepFor = (target: VoiceTurnTarget | null) => {
    keptForRef.current = target;
    setKeptFor(target);
  };
  useEffect(() => {
    textRef.current = text;
    // An emptied bar has nothing left to keep for anyone.
    if (!text.trim()) keptForRef.current = null;
  }, [text]);
  // Rebuilt every render on purpose: it reads the latest nodes and routes, and holds no state.
  // Its routes touch refs only when a voice turn calls them (an event), never while this renders.
  // eslint-disable-next-line react-hooks/refs
  const adapter: CanvasVoiceAdapter = createCanvasVoiceAdapter({
    getNodes: () => nodes,
    getRoster: () => agentStatusRegistry.list(),
    getInputSettings: getVoiceInputSettings,
    hasCommandVerb,
    routes: {
      command: (text, options) => submitQuery(text, options),
      dictate: async (agentId, agentName, text, options) => {
        // A message for the agent holding a Held Prompt is sent with it, as one, and says so.
        const joined = heldPrompt.join(agentId);
        const result = await dispatchDictation(agentId, agentName, text, options);
        if (joined && result.delivery !== "failed") {
          setTrace({ text: `Sent together with the text waiting in ${joined}'s prompt.`, tone: "ok" });
        }
        return result;
      },
      insertAgent: (agentId, agentName, text) => heldPrompt.place(agentId, agentName, text),
      insertTerminal: (nodeId, text) => insertTerminalDictation?.(nodeId, text) ?? false,
      submitTerminal: async (nodeId, nodeName, text, options) =>
        (await submitTerminal?.(nodeId, nodeName, text, options)) !== false,
      transform: async (nodeId, instruction, selection, signal) =>
        (await runTransform(nodeId, instruction, selection, signal)) !== false,
    },
    ui: {
      setText,
      focusInput,
      setTrace,
      hasText: () => textRef.current.trim() !== "",
      keepFor,
      interruptSpeech: () => speechGate.interrupt(),
    },
    liveTools,
  });
  return { adapter, keptFor, keptForRef, keepFor };
}
