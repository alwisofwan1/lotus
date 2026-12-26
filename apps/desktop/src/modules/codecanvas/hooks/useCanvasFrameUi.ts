"use client";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { Node, ReactFlowInstance } from "@xyflow/react";
import { getTerminalActivity } from "@/modules/codespace/services/terminal-activity-registry";
import type { FrameActions } from "../components/nodes/frame-actions-context";
import { boardBlockReason } from "../services/canvas-board-space";
import { boardAddRule, windowSpaceFor } from "../services/canvas-board-rules";
import { useAddBoard, useFollowNewSpace } from "./useAddBoard";
import { canvasFrameDropStore } from "../services/canvas-frame-drop-store";
import { canvasFrameNoticeStore } from "../services/canvas-frame-notice-store";
import { pickFrameSuggestion, readDismissedSuggestions, writeDismissedSuggestions } from "../services/canvas-frame-suggestion";
import { buildFrameSwitcher } from "../services/canvas-frame-switcher";
import { frameColorCss } from "../services/canvas-frame-palette";
import { canvasSpaceFlashStore } from "../services/canvas-space-flash-store";
import { canvasSpaceDragStore } from "../services/canvas-space-drag-store";
import { paneLabel } from "../services/canvas-space-minimize";
import { pickSpaceNotice } from "../services/canvas-space-notice";
import {
  canAddFrame,
  canCreateFrame,
  frameDeletionSummary,
  frameIdOf,
  frameTitleOf,
  framesInOrder,
  isFrameNode,
  membershipChangesForDrop,
  membershipToastText,
  tryCreateFrameFromSelection,
  type FrameMoveResult,
  type FrameSeed,
  type LiveSessions,
  type MembershipChange,
} from "../services/canvas-frames";
import type { AgentStatusSnapshot } from "../services/agent-status-registry";
import { forgetBoardConversation } from "../services/board-agent/board-agent-chat";
import type { CanvasCommand, CanvasCommandResult } from "../services/commands/canvas-command";
import { buildSpawnFirstAgentDefinition } from "../services/spawn-first-agent";
import { currentNamePool } from "@/lib/agent-naming";

type FrameCommand = Extract<CanvasCommand, { kind: "create-frame" | "move-to-frame" | "fly-to-frame" }>;

interface FrameUiDeps {
  nodes: Node[];
  nodesLatestRef: MutableRefObject<Node[]>;
  flowInstance: ReactFlowInstance | null;
  /**
   * Focus a Frame (decision 35): arrange its members to fill the screen and fit the camera to them.
   * The ONE function every fly-to-Frame path calls (chips, ⌥1–9, Overview, NL "buka X").
   */
  focusFrame: (frameId: string) => void;
  /** Make a Frame the active one (decision 36) without moving the camera: title-tab interaction. */
  activateFrame: (frameId: string) => void;
  /** Live agent roster (the switcher chips, the Overview labels and the delete summary read it). */
  liveAgentStatuses: AgentStatusSnapshot[];
  applyFrameMembership: (changes: readonly MembershipChange[], direction: "forward" | "reverse") => void;
  sendNodesToFrame: (ids: readonly string[], frameId: string | undefined) => Pick<FrameMoveResult, "changes"> & { undo: () => void };
  createFrame: (ids: string[], seed?: FrameSeed) => string | null;
  addEmptyFrame: (centre: { x: number; y: number }) => string | null;
  addBoardFrame: (centre: { x: number; y: number }, into?: string) => string | null;
  addFrameInBox: (box: { x: number; y: number; w: number; h: number }) => string | null;
  renameFrameNode: FrameActions["rename"];
  recolorFrameNode: FrameActions["recolor"];
  fitFrameNode: FrameActions["fit"];
  dissolveFrame: (ids: string[]) => void;
  deleteFrameAndContents: (frameId: string) => void | Promise<void>;
  spawnCentreRef: { readonly current: (() => { x: number; y: number } | null) | null };
  runCanvasCommand: (command: CanvasCommand) => CanvasCommandResult | undefined;
  teamLabel: string | undefined;
  undoHistory: () => void;
  clearHistory: () => void;
  resetTerminal: (nodeId: string) => void;
  onToolDone: () => void;
  /** Receives the NL / voice Frame commands (the command center routes them here). */
  frameCommandRef: MutableRefObject<(command: FrameCommand) => CanvasCommandResult>;
}

/**
 * The Space UI around the canvas (ADR-0050; Frames are called Spaces in the UI): the Notice Lane
 * (membership toast with its Undo, refusals, the Space Suggestion), switcher / ⌥N navigation with
 * the name flash, the NL and voice Frame commands, the Space actions and the delete-with-contents
 * dialog. Lifted out of CanvasPage, which only wires the result into the tree.
 */
export function useCanvasFrameUi(deps: FrameUiDeps) {
  const {
    nodes, nodesLatestRef, focusFrame, activateFrame, liveAgentStatuses, applyFrameMembership, sendNodesToFrame, createFrame,
    addEmptyFrame, addBoardFrame, addFrameInBox, renameFrameNode, recolorFrameNode, fitFrameNode, dissolveFrame, deleteFrameAndContents,
    spawnCentreRef, runCanvasCommand, teamLabel, undoHistory, clearHistory, resetTerminal, onToolDone, frameCommandRef,
  } = deps;

  // ── Membership toast ──
  const [frameToast, setFrameToast] = useState<{ text: string; changes: MembershipChange[]; undo?: () => void; go?: () => void; notice?: boolean } | null>(null);
  const frameToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dismissFrameToast = useCallback(() => {
    if (frameToastTimerRef.current) clearTimeout(frameToastTimerRef.current);
    frameToastTimerRef.current = null;
    setFrameToast(null);
  }, []);
  useEffect(() => () => { if (frameToastTimerRef.current) clearTimeout(frameToastTimerRef.current); }, []);
  const offerMembershipToast = useCallback((changes: MembershipChange[], extra?: { text?: string; undo?: () => void; go?: () => void }) => {
    if (frameToastTimerRef.current) clearTimeout(frameToastTimerRef.current);
    setFrameToast({ text: extra?.text ?? membershipToastText(nodesLatestRef.current, changes[0]), changes, undo: extra?.undo, go: extra?.go });
    frameToastTimerRef.current = setTimeout(() => setFrameToast(null), 6000);
  }, [nodesLatestRef]);
  // Refusals raised by the Frame operations (limit, overlap): a text-only toast, no Undo.
  useEffect(() => canvasFrameNoticeStore.subscribe((text) => {
    if (frameToastTimerRef.current) clearTimeout(frameToastTimerRef.current);
    setFrameToast({ text, changes: [], notice: true });
    frameToastTimerRef.current = setTimeout(() => setFrameToast(null), 4000);
  }), []);
  const commitFrameDrop = useCallback((dragged: Node[]) => {
    canvasFrameDropStore.set(null);
    const changes = membershipChangesForDrop(nodesLatestRef.current, dragged);
    if (changes.length === 0) return;
    applyFrameMembership(changes, "forward");
    offerMembershipToast(changes);
  }, [applyFrameMembership, offerMembershipToast, nodesLatestRef]);
  const handleFrameToastUndo = useCallback(() => {
    const undo = frameToast?.undo;
    dismissFrameToast();
    if (undo) undo();
    else undoHistory();
  }, [dismissFrameToast, undoHistory, frameToast]);

  // ── Switcher, navigation, send-selection ──
  const frameSwitcher = useMemo(() => buildFrameSwitcher(nodes, liveAgentStatuses), [nodes, liveAgentStatuses]);
  const goToFrame = useCallback((frameId: string) => {
    const frame = nodesLatestRef.current.find((n) => n.id === frameId && isFrameNode(n));
    if (!frame) return;
    // One mode (mockups/canvas-one-mode.html): every way to a Space enters it, like the Top Bar chips.
    if (!canvasSpaceFocusStore.request(frameId)) focusFrame(frameId);
    const colorId = (frame.data as { colorId?: unknown }).colorId;
    canvasSpaceFlashStore.show(frameTitleOf(frame) || "Space", frameColorCss(typeof colorId === "string" ? colorId : undefined));
  }, [focusFrame, nodesLatestRef]);
  // Numbered like the switcher chips and the Overview labels: array order, one shared function.
  const frameIdAt = (index: number): string | undefined => framesInOrder(nodesLatestRef.current)[index - 1]?.id;
  const goToFrameAt = (index: number) => {
    const id = frameIdAt(index);
    if (id) goToFrame(id);
  };
  // The nodes move INSIDE the Frame too (it grows to fit), and the toast's Undo restores all of it.
  const moveIntoFrameWithToast = (ids: readonly string[], frameId: string | undefined, text?: string, go?: () => void): boolean => {
    const result = sendNodesToFrame(ids, frameId);
    if (result.changes.length === 0) return false;
    offerMembershipToast([...result.changes], { text, undo: result.undo, go });
    return true;
  };
  // A pane dragged onto another Space's pill in the Top Bar (CanvasSpacePaneDrag): moved, with the same toast.
  const moveIntoFrameRef = useRef(moveIntoFrameWithToast);
  // Says which pane went where (mockups/canvas-drag-to-topbar.html), and offers to follow it there.
  const goToFrameRef = useRef(goToFrame);
  useEffect(() => {
    moveIntoFrameRef.current = moveIntoFrameWithToast;
    goToFrameRef.current = goToFrame;
  });
  useEffect(() => canvasSpaceDragStore.onMoveRequest((nodeId, frameId) => {
    const nodes = nodesLatestRef.current;
    const pane = nodes.find((n) => n.id === nodeId);
    const target = nodes.find((n) => n.id === frameId);
    const space = (target && frameTitleOf(target)) || "that Space";
    const text = pane ? `${paneLabel(pane)} moved to ${space}` : undefined;
    moveIntoFrameRef.current([nodeId], frameId, text, () => {
      dismissFrameToast();
      goToFrameRef.current(frameId);
    });
  }), [nodesLatestRef, dismissFrameToast]);
  const moveSelectionToFrameAt = (index: number) => {
    const id = frameIdAt(index);
    if (!id) return;
    moveIntoFrameWithToast(nodesLatestRef.current.filter((n) => n.selected).map((n) => n.id), id);
  };

  // NL bar + voice Frame commands. Safe ops: apply at once, offer the toast with an exact Undo. An op
  // that would change nothing reports why instead of toasting.
  useEffect(() => {
    frameCommandRef.current = (command) => {
      const current = nodesLatestRef.current;
      if (command.kind === "fly-to-frame") {
        goToFrame(command.frameId);
        return {};
      }
      if (command.kind === "move-to-frame") {
        if (!moveIntoFrameWithToast(command.nodeIds, command.frameId)) {
          if (command.frameId && boardAddRule(current, command.frameId)) return { error: "A board holds drawings only." };
          return { error: command.frameId ? "Already in that Space." : "Not in a Space." };
        }
        return {};
      }
      const members = current.filter((n) => command.nodeIds.includes(n.id));
      if (!canCreateFrame(members)) return { error: "Nothing there can go in a Space." };
      // Ask first, so a refusal is reported for what it is (Frame limit, overlap), not as "nothing there".
      const dry = tryCreateFrameFromSelection(current, members.map((n) => n.id), "dry-run", { title: command.title });
      if (!dry.ok) return { error: dry.message };
      const frameId = createFrame(members.map((n) => n.id), { title: command.title });
      if (!frameId) return { error: "Nothing there can go in a Space." };
      const changes: MembershipChange[] = members
        .filter((n) => !isFrameNode(n))
        .map((n) => ({ nodeId: n.id, from: frameIdOf(n), to: frameId }));
      offerMembershipToast(changes, {
        text: command.title ? `Space ${command.title} created` : "Space created",
        undo: () => {
          dissolveFrame([frameId]);
          applyFrameMembership(changes.filter((c) => c.from), "reverse");
        },
      });
      return { nodeId: frameId };
    };
  });

  const handleCreateFrameAtCentre = useCallback(() => {
    addEmptyFrame(spawnCentreRef.current?.() ?? { x: 0, y: 0 });
  }, [addEmptyFrame, spawnCentreRef]);
  // Frame tool (press N, drag): an empty Frame filling the dragged box, then back to select.
  const handleFrameToolCreate = useCallback((box: { x: number; y: number; w: number; h: number }) => {
    addFrameInBox(box);
    onToolDone();
  }, [addFrameInBox, onToolDone]);

  // ── Title-tab actions and delete-with-contents ──
  const [requestedDeleteTarget, setFrameDeleteTarget] = useState<string | null>(null);
  // The Frame vanishing (undo, agent) while the dialog is open closes it: no target, no dialog.
  const frameDeleteTarget = requestedDeleteTarget && nodes.some((n) => n.id === requestedDeleteTarget) ? requestedDeleteTarget : null;
  const addBoard = useAddBoard({ nodes, nodesLatestRef, addBoardFrame, spawnCentreRef });
  const followNewSpace = useFollowNewSpace(nodes);
  // Every title-tab action is an interaction with that Frame, so it becomes the active one (decision 36).
  const frameActions = useMemo<FrameActions>(() => ({
    rename: (frameId, title) => { activateFrame(frameId); renameFrameNode(frameId, title); },
    recolor: (frameId, colorId) => { activateFrame(frameId); recolorFrameNode(frameId, colorId); },
    fit: (frameId) => { activateFrame(frameId); fitFrameNode(frameId); },
    deleteKeepMembers: (frameId) => dissolveFrame([frameId]),
    requestDeleteWithContents: setFrameDeleteTarget,
    boardBlock: (frameId) => boardBlockReason(nodesLatestRef.current, frameId),
    addRule: (frameId) => boardAddRule(nodesLatestRef.current, frameId),
    spawn: (fromFrameId, kind, options) => {
      if (kind === "board") {
        addBoard(fromFrameId);
        return;
      }
      // From a Board, a window opens in the nearest other Space (or a new one), and the view goes with it.
      const home = windowSpaceFor(nodesLatestRef.current, fromFrameId);
      const frameId = home ?? addEmptyFrame(spawnCentreRef.current?.() ?? { x: 0, y: 0 });
      if (!frameId) return;
      if (!home) followNewSpace(frameId);
      else if (home !== fromFrameId) goToFrame(home);
      activateFrame(frameId);
      if (kind === "terminal" || kind === "note" || kind === "context") {
        runCanvasCommand({ kind: "create-node", nodeType: kind, frameId });
        return;
      }
      if (kind === "browser") {
        runCanvasCommand({ kind: "create-browser", frameId, url: options?.url });
        return;
      }
      const takenNames = nodesLatestRef.current
        .filter((n) => n.type === "agent")
        .map((n) => String((n.data as { name?: string }).name ?? ""));
      runCanvasCommand({
        kind: "create-agent",
        definition: buildSpawnFirstAgentDefinition("claude", takenNames, { pool: currentNamePool() }),
        options: { teamLabel, frameId },
      });
    },
  }), [activateFrame, renameFrameNode, recolorFrameNode, fitFrameNode, dissolveFrame, runCanvasCommand, teamLabel, nodesLatestRef, addBoard, addEmptyFrame, spawnCentreRef, followNewSpace, goToFrame]);
  // What would actually stop: agents with a live session, terminals executing something.
  const liveSessions = useMemo<LiveSessions>(() => {
    const byId = new Map(liveAgentStatuses.map((s) => [s.id, s.status]));
    return {
      agentStatus: (id) => byId.get(id),
      terminalRunning: (id) => {
        const data = nodes.find((n) => n.id === id)?.data as { runtimePaneId?: unknown } | undefined;
        return getTerminalActivity(typeof data?.runtimePaneId === "string" ? data.runtimePaneId : id) === "running";
      },
    };
  }, [liveAgentStatuses, nodes]);
  const frameDeleteSummary = useMemo(
    () => (frameDeleteTarget ? frameDeletionSummary(nodes, frameDeleteTarget, liveSessions) : null),
    [frameDeleteTarget, nodes, liveSessions],
  );
  const frameDeleteTitle = frameDeleteTarget ? frameTitleOf(nodes.find((n) => n.id === frameDeleteTarget) ?? ({} as Node)) : "";
  const confirmDeleteWithContents = useCallback(() => {
    if (!frameDeleteTarget) return;
    const { memberIds } = frameDeletionSummary(nodesLatestRef.current, frameDeleteTarget, liveSessions);
    for (const id of memberIds) resetTerminal(id);
    setFrameDeleteTarget(null);
    // Sessions ended: nothing left for Undo to bring back, so the history is dropped too. Only once the removal
    // has landed: the members close one by one, and clearing first left the Frame's own removal on the stack.
    void Promise.resolve(deleteFrameAndContents(frameDeleteTarget)).finally(clearHistory);
    forgetBoardConversation(frameDeleteTarget);
  }, [frameDeleteTarget, deleteFrameAndContents, clearHistory, resetTerminal, liveSessions, nodesLatestRef]);
  const deleteFrameOnly = useCallback(() => {
    if (!frameDeleteTarget) return;
    dissolveFrame([frameDeleteTarget]);
    setFrameDeleteTarget(null);
  }, [frameDeleteTarget, dissolveFrame]);

  // ── Space Suggestion (the first-Frame hint is gone: decision 6, two ways to make a Space) ──
  const [dismissedSuggestions, setDismissedSuggestions] = useState<ReadonlySet<string> | null>(null); // null until storage is read
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setDismissedSuggestions(readDismissedSuggestions()); }, []);
  const frameSuggestion = useMemo(
    () => (!dismissedSuggestions || !canAddFrame(nodes) ? null : pickFrameSuggestion(nodes, dismissedSuggestions)),
    [nodes, dismissedSuggestions],
  );
  const dismissFrameSuggestion = useCallback((key: string) => {
    setDismissedSuggestions((prev) => {
      const next = new Set(prev ?? []);
      next.add(key);
      writeDismissedSuggestions(next);
      return next;
    });
  }, []);
  const acceptFrameSuggestion = useCallback(() => {
    if (!frameSuggestion) return;
    createFrame(frameSuggestion.memberIds, {
      title: frameSuggestion.context,
      ...(frameSuggestion.taskKey ? { taskKey: frameSuggestion.taskKey } : {}),
    });
  }, [frameSuggestion, createFrame]);
  const frameSelectionIds = useMemo(
    () => nodes.filter((n) => n.selected && !isFrameNode(n) && n.type !== "skill" && n.type !== "skills").map((n) => n.id),
    [nodes],
  );

  const spaceNotice = pickSpaceNotice({
    toast: frameToast,
    onUndo: handleFrameToastUndo,
    suggestion: frameSuggestion,
    onAcceptSuggestion: acceptFrameSuggestion,
    onDismissSuggestion: dismissFrameSuggestion,
  });

  return {
    spaceNotice, commitFrameDrop,
    frameSwitcher, goToFrame, goToFrameAt, moveSelectionToFrameAt,
    handleCreateFrameAtCentre, handleFrameToolCreate,
    frameActions, frameDeleteTarget, frameDeleteSummary, frameDeleteTitle, cancelFrameDelete: () => setFrameDeleteTarget(null),
    confirmDeleteWithContents, deleteFrameOnly,
    frameSelectionIds,
  };
}
