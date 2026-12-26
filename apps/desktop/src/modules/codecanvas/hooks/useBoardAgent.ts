"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReactFlow, useStore, type Node } from "@xyflow/react";
import type { Attachment } from "@/modules/chat/domain/thread-event";
import { useChatThread } from "@/modules/chat/view-model/useChatThread";
import { pendingDraftBatches, showDraftInPanel, useDraftBatches, type DraftBatch } from "../services/agent-draw/agent-draw-ledger";
import type { DrawApplication } from "../services/agent-draw/canvas-draw-runtime";
import { boardThread, declineBoardInteraction, sendBoardMessage, stopBoardAgent } from "../services/board-agent/board-agent-chat";
import { BOARD_AGENT_NAME, boardAgentStore, useBoardConversation, type BoardAgentRunner } from "../services/board-agent/board-agent-store";
import { anchorFor, boardContext, boardShapeNodes, buildBoardDraw, cameraFor, drawingsOnBoard, inBoardCoordinates, recordIds, replacedIds } from "../services/board-agent/board-draw";
import { measureBoardText } from "../services/board-agent/measure-board-text";
import { wrapBoardAsk } from "../services/board-agent/board-prompt";
import { nodeRect, shapesBounds, type Rect } from "../services/board-agent/board-shapes";
import { boardTurns, type BoardTurn } from "../services/board-agent/board-turns";
import { canvasEaseOutQuint, canvasMotionEnabled } from "../services/canvas-motion";

/** What a turn's picture is on the Board now. */
export type BoardTurnStatus = "waiting" | "on-board" | "changed" | "discarded" | "stopped" | null;

export interface BoardTurnView extends BoardTurn {
  status: BoardTurnStatus;
  /** Its shapes that are on the Board now. */
  ids: string[];
}

interface Deps {
  boardId: string;
  cwd: string | null;
  open: boolean;
  commit: (application: DrawApplication, opts: { agentName: string }) => void;
  apply: (batch: DraftBatch) => void;
  discard: (batch: DraftBatch) => void;
}

/** Screen space the panel (right), the tool rail (left) and the Top Bar take. */
const PANEL_ROOM = 364;
const freeArea = (width: number, height: number, open: boolean): Rect => ({ x: 66, y: 60, w: Math.max(120, width - 66 - (open ? PANEL_ROOM : 24)), h: Math.max(120, height - 60 - 84) });

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The conversation of the Board in Focus: its history, what is being drawn right now, and what the user can do. */
export function useBoardAgent({ boardId, cwd, open, commit, apply, discard }: Deps) {
  const flow = useReactFlow();
  const nodes = useStore((s) => s.nodes) as Node[];
  const edges = useStore((s) => s.edges);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const conversation = useBoardConversation(boardId);
  const claude = useChatThread(conversation.threads.claude ?? null);
  const codex = useChatThread(conversation.threads.codex ?? null);
  const batches = useDraftBatches();
  const [sending, setSending] = useState<BoardTurn | null>(null);
  const [spot, setSpot] = useState<{ turnId: string; x: number; y: number } | null>(null);

  const shapes = useMemo(() => boardShapeNodes(nodes, boardId), [nodes, boardId]);
  const board = nodes.find((n) => n.id === boardId);
  const originX = board?.position.x ?? 0;
  const originY = board?.position.y ?? 0;
  const origin = useMemo(() => ({ x: originX, y: originY }), [originX, originY]);
  const selection = useMemo(() => shapes.filter((n) => n.selected).map((n) => n.id), [shapes]);

  const stored = useMemo(() => boardTurns([{ who: "claude", state: claude.state }, { who: "codex", state: codex.state }]), [claude.state, codex.state]);
  // The message just sent shows at once; the thread's own turn takes its place when it starts.
  const sent = sending && !stored.some((t) => t.requestId === sending.requestId) ? sending : null;
  const turns = useMemo<BoardTurnView[]>(() => {
    const onBoard = new Map(drawingsOnBoard(conversation, shapes).map((d) => [d.turnId, d.ids]));
    const waiting = new Set(batches.map((b) => b.batchId));
    return [...stored, ...(sent ? [sent] : [])].map((turn) => {
      const record = conversation.turns[turn.id];
      const ids = onBoard.get(turn.id) ?? [];
      const status: BoardTurnStatus = turn.phase === "stopped" ? "stopped"
        : !record || !turn.drawing ? null
          : record.state === "discarded" ? "discarded"
            : waiting.has(record.batchId) ? "waiting"
              : ids.length > 0 ? "on-board" : "changed";
      return { ...turn, status, ids };
    });
  }, [stored, sent, conversation, shapes, batches]);

  const newest = turns.at(-1) ?? null;
  const live = newest?.phase === "working" ? newest : null;
  const waiting = turns.findLast((t) => t.status === "waiting") ?? null;
  const loading = (Boolean(conversation.threads.claude) && !claude.state && !claude.error) || (Boolean(conversation.threads.codex) && !codex.state && !codex.error);

  // Everything the callbacks and the effects below read at the moment they run.
  const now = useRef({ cwd, open, width, height, origin, turns, selection, commit, apply, discard });
  useEffect(() => { now.current = { cwd, open, width, height, origin, turns, selection, commit, apply, discard }; });

  // A drawing gets its place as soon as its size is known, and the camera goes there.
  const drawing = live?.drawing ?? null;
  const sized = drawing !== null && (inBoardCoordinates(drawing) ? drawing.shapes.length > 0 : (drawing.w !== null && drawing.h !== null) || drawing.shapes.length > 0);
  const liveId = live?.id ?? null;
  useEffect(() => {
    if (!liveId || !drawing || !sized || spot?.turnId === liveId) return;
    const { width: w, height: h, open: isOpen, origin: at } = now.current;
    const free = freeArea(w, h, isOpen);
    const camera = flow.getViewport();
    const view: Rect = { x: (free.x - camera.x) / camera.zoom, y: (free.y - camera.y) / camera.zoom, w: free.w / camera.zoom, h: free.h / camera.zoom };
    const anchor = inBoardCoordinates(drawing) ? at : anchorFor(drawing, boardShapeNodes(flow.getNodes(), boardId).map(nodeRect), view);
    const box = shapesBounds(drawing.shapes);
    const rect = inBoardCoordinates(drawing) && box
      ? { ...box, x: box.x + anchor.x, y: box.y + anchor.y }
      : { ...anchor, w: Math.max(drawing.w ?? 0, box?.w ?? 0), h: Math.max(drawing.h ?? 0, box?.h ?? 0) };
    const target = cameraFor(rect, camera, free);
    if (target) void flow.setViewport(target, { duration: canvasMotionEnabled() ? 420 : 0, ease: canvasEaseOutQuint });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the place depends on the camera and the Board at this moment, and must not move later
    setSpot({ turnId: liveId, x: anchor.x, y: anchor.y });
  }, [liveId, drawing, sized, spot, flow, boardId]);

  // A finished drawing becomes real shapes, once, as a draft. Also one that finished while the Board was closed.
  useEffect(() => {
    if (!newest || newest.phase !== "done" || !newest.drawing || newest.drawing.shapes.length === 0 || !board) return;
    const kept = boardAgentStore.get(boardId);
    if (kept.turns[newest.id]) return;
    const onBoard = boardShapeNodes(flow.getNodes(), boardId);
    const removeIds = replacedIds(newest.drawing, kept, onBoard);
    const free = freeArea(now.current.width, now.current.height, now.current.open);
    const camera = flow.getViewport();
    const anchor = inBoardCoordinates(newest.drawing) ? now.current.origin
      : spot?.turnId === newest.id ? spot
        : anchorFor(newest.drawing, onBoard.map(nodeRect), { x: (free.x - camera.x) / camera.zoom, y: (free.y - camera.y) / camera.zoom, w: free.w / camera.zoom, h: free.h / camera.zoom });
    const replaced = onBoard.filter((n) => removeIds.includes(n.id));
    const app = buildBoardDraw({ drawing: newest.drawing, boardId, anchor, replaced, measure: measureBoardText, makeId: () => crypto.randomUUID() });
    if ("error" in app) {
      console.warn("[board-agent] a drawing could not be placed", app.error);
      return;
    }
    // Recorded first: this effect can run again before the canvas has the new shapes.
    boardAgentStore.recordTurn(boardId, newest.id, { batchId: app.batchId, ids: recordIds(app.createdIds, removeIds, kept, onBoard), state: "drawn" });
    now.current.commit(app, { agentName: BOARD_AGENT_NAME[newest.who] });
    showDraftInPanel(app.batchId);
  }, [newest, spot, board, boardId, flow]);

  const select = useCallback((ids: readonly string[]) => {
    const wanted = new Set(ids);
    flow.setNodes((all) => all.map((n) => (Boolean(n.selected) === wanted.has(n.id) ? n : { ...n, selected: wanted.has(n.id) })));
  }, [flow]);

  const declined = useRef(new Set<string>());
  useEffect(() => {
    for (const [threadId, state] of [[conversation.threads.claude, claude.state], [conversation.threads.codex, codex.state]] as const) {
      for (const { interaction, resolution } of (threadId && state?.interactions) || []) {
        if (resolution || declined.current.has(interaction.id)) continue;
        declined.current.add(interaction.id);
        void declineBoardInteraction(threadId!, interaction.id, interaction.kind).catch((error: unknown) => console.warn("[board-agent] could not answer the agent", error));
      }
    }
  }, [conversation.threads, claude.state, codex.state]);

  const settle = useCallback((turnId: string, keep: boolean) => {
    const record = boardAgentStore.get(boardId).turns[turnId];
    const batch = pendingDraftBatches().find((b) => b.batchId === record?.batchId);
    if (!record || !batch) return;
    if (keep) now.current.apply(batch);
    else {
      now.current.discard(batch);
      boardAgentStore.recordTurn(boardId, turnId, { ...record, state: "discarded" });
    }
  }, [boardId]);

  /** Sends one message. False when it did not go out; the composer keeps the words then. */
  const send = useCallback(async (ask: string, attachments: readonly Attachment[]): Promise<boolean> => {
    const { turns: before, selection: selected, cwd: folder } = now.current;
    if (before.at(-1)?.phase === "working") return false;
    // Going on means the last drawing is fine.
    for (const turn of before) if (turn.status === "waiting") settle(turn.id, true);
    const runner = boardAgentStore.get(boardId).runner;
    const requestId = crypto.randomUUID();
    const turn: BoardTurn = { id: requestId, requestId, who: runner, ask, say: "", drawing: null, phase: "working", error: null, startedAt: Date.now() };
    setSending(turn);
    try {
      const threadId = await boardThread(boardId, runner, folder);
      boardAgentStore.update(boardId, (c) => ({ ...c, selection: selected }));
      const context = boardContext({
        conversation: boardAgentStore.get(boardId),
        nodes: boardShapeNodes(flow.getNodes(), boardId),
        edges: flow.getEdges(),
        origin: now.current.origin,
        selection: selected,
        titleOf: (id) => before.find((t) => t.id === id)?.drawing?.title ?? "Drawing",
        elsewhere: before.filter((t) => t.who !== runner).slice(-6).map((t) => t.ask),
      });
      // It went into the message; what comes back should not be drawn under selection frames.
      select([]);
      await sendBoardMessage(threadId, wrapBoardAsk(ask, context), requestId, attachments);
      return true;
    } catch (error) {
      setSending({ ...turn, phase: "failed", error: messageOf(error) });
      return false;
    }
  }, [boardId, flow, settle, select]);

  const stop = useCallback(() => {
    const working = now.current.turns.at(-1);
    const threadId = working?.phase === "working" ? boardAgentStore.get(boardId).threads[working.who] : undefined;
    if (threadId) void stopBoardAgent(threadId).catch((error: unknown) => console.warn("[board-agent] could not stop the agent", error));
  }, [boardId]);

  return {
    turns, live, waiting, loading, selection, shapes, edges,
    problem: claude.error ?? codex.error,
    runner: conversation.runner,
    setRunner: useCallback((runner: BoardAgentRunner) => boardAgentStore.setRunner(boardId, runner), [boardId]),
    /** Where the drawing in progress stands, and the shapes it takes the place of. */
    ink: live?.drawing && spot?.turnId === live.id
      ? { x: spot.x, y: spot.y, shapes: live.drawing.shapes, hides: replacedIds(live.drawing, conversation, shapes), who: BOARD_AGENT_NAME[live.who] }
      : null,
    send, stop, settle, select,
  };
}

export type BoardAgent = ReturnType<typeof useBoardAgent>;
