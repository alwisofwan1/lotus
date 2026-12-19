"use client";
import { useMemo, type RefObject } from "react";
import { useLatestRef } from "./useLatestRef";
import type { Node } from "@xyflow/react";
import { composerTargetFor } from "../services/voice/composer-target";
import { buildCanvasVoiceContextFromNodes } from "../services/voice/canvas-voice-node-context";
import { resolveAddressedCanvasTerminalText } from "../services/terminal/canvas-terminal-delivery";
import { agentStatusRegistry } from "../services/agent-status-registry";
import type { CanvasTurnVoiceController } from "../services/voice/use-canvas-turn-voice-controller";
import { useAgentRosterKey } from "./useAgentRosterKey";

export interface ComposerTarget {
  label: string;
  /** No agent named — Lotus decides. */
  decides: boolean;
  /** Kept for a node focus has since left. */
  locked: boolean;
}

interface Options {
  liveActive: boolean;
  recording: boolean;
  interim: string;
  text: string;
  captureRoute: CanvasTurnVoiceController["captureRoute"];
  keptFor: CanvasTurnVoiceController["keptFor"];
  nodes: Node[];
  hasCommandVerb: (query: string) => boolean;
}

/**
 * The Composer Target: where Enter sends what is in the field now — or, while the mic is open, the
 * words heard so far — read off the router's fast path (no model call). A capture reads it from
 * focus as it was when the mic opened, and text kept in the bar from the node it was spoken to:
 * that is where each goes.
 *
 * `labelRef` always holds the current label, so a typed send can read where it went at Enter without
 * taking the target as a dependency.
 */
export function useComposerTarget({
  liveActive,
  recording,
  interim,
  text,
  captureRoute,
  keptFor,
  nodes,
  hasCommandVerb,
}: Options): { composerTarget: ComposerTarget | null; labelRef: RefObject<string | null> } {
  const targetText = recording && interim ? interim : text;
  const rosterKey = useAgentRosterKey();
  const composerTarget = useMemo<ComposerTarget | null>(() => {
    if (liveActive) return null;
    const target = composerTargetFor(
      targetText,
      captureRoute?.context ?? buildCanvasVoiceContextFromNodes(nodes, agentStatusRegistry.list(), keptFor ?? undefined),
      { hasCommandVerb, addressedTerminal: (words) => resolveAddressedCanvasTerminalText(words, nodes) },
      captureRoute?.forcedMode ?? undefined,
    );
    if (target.to === "lotus") return { label: "Lotus", decides: target.decides, locked: false };
    // Kept for a node focus has since left: Enter still goes there, and the lock says so.
    const locked = !captureRoute && !!keptFor && !nodes.some((node) => node.selected && node.id === keptFor.id);
    return { label: target.name, decides: false, locked };
    // `rosterKey` re-reads the registry when an agent joins, leaves or is renamed.
  },[liveActive, targetText, captureRoute, keptFor, nodes, hasCommandVerb, rosterKey]);
  const labelRef = useLatestRef<string | null>(composerTarget?.label ?? null);
  return { composerTarget, labelRef };
}
