"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useReactFlow, useStore, type Node } from "@xyflow/react";
import type { DeviceMode } from "@/lib/browser-viewport";
import type { Attachment } from "@/modules/chat/domain/thread-event";
import { useChatThread } from "@/modules/chat/view-model/useChatThread";
import type { DrawApplication } from "../services/agent-draw/canvas-draw-runtime";
import { boardThread, declineBoardInteraction, sendBoardMessage, stopBoardAgent } from "../services/board-agent/board-agent-chat";
import { BOARD_AGENT_NAME, boardAgentStore, useBoardConversation, type BoardAgentRunner, type BoardConversation, type BoardModelPick } from "../services/board-agent/board-agent-store";
import { pageShows } from "../services/board-agent/board-page";
import { buildPageDraw, pagePlace } from "../services/board-agent/board-page-draw";
import { boardPartStore, useBoardPart } from "../services/board-agent/board-part-store";
import { isDrawn, type BoardDrawing } from "../services/board-agent/board-reply";
import { placeBeside, sizeAsked, sizeDrawing, sizePages } from "../services/board-agent/board-size-design";
import { anchorFor, boardContext, boardShapeNodes, buildBoardDraw, cameraFor, drawingsOnBoard, freeArea, inBoardCoordinates, replacedIds } from "../services/board-agent/board-draw";
import { measureBoardText } from "../services/board-agent/measure-board-text";
import { boardCompareStore } from "../services/board-agent/board-compare-store";
import type { BoardJob } from "../services/board-agent/board-build";
import { wrapBoardAsk } from "../services/board-agent/board-prompt";
import { boundsOf, nodeRect, shapesBounds, shapesOfNodes, type Rect } from "../services/board-agent/board-shapes";
import { boardTurns, type BoardTurn } from "../services/board-agent/board-turns";
import { bringBack, canUndo, dropDrawing, inTheWayOf, recordDrawing, undoDrawing, versionsOf, type BoardSwap } from "../services/board-agent/board-versions";
import { canvasEaseOutQuint, canvasMotionEnabled } from "../services/canvas-motion";

/** What a turn's picture is on the Board now. "gone": the user deleted it. "expired": it was replaced, and too long ago to come back. "unfit": its change did not fit the page. */
export type BoardTurnStatus = "on-board" | "shelved" | "undone" | "gone" | "expired" | "stopped" | "unfit" | null;

export interface BoardTurnView extends BoardTurn {
  status: BoardTurnStatus;
  /** Its shapes that are on the Board now. */
  ids: string[];
  /** Which version of its drawing this is; null when there is only one. */
  version: number | null;
  /** The newest drawing on the Board: the one shown large. */
  current: boolean;
  canUndo: boolean;
  canReturn: boolean;
  /** It is a page of this job at one more size. */
  size: { job: BoardJob; mode: DeviceMode } | null;
}

/** What a button says with a message. */
export interface BoardAskAbout {
  /** The shapes it is about, in the place of the selection. */
  about: readonly string[];
  note?: string;
  requestId?: string;
}

interface Deps {
  boardId: string;
  cwd: string | null;
  open: boolean;
  commit: (application: DrawApplication, opts: { agentName: string }) => void;
  /** Puts the pen away. A new Board starts with the pen, and its layer takes every click. */
  onPointer: () => void;
}


const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** How long a written page stays over its own frame while that one loads. */
const PAGE_HANDOVER_MS = 350;

type Size = BoardTurnView["size"];
/** The shapes an answer takes the place of. A page for one more size only takes that of the one before it. */
function takenIds(drawing: BoardDrawing, size: Size, conversation: BoardConversation, onBoard: readonly Node[]): string[] {
  if (!size) return replacedIds(drawing, conversation, onBoard);
  return sizePages(size.job, onBoard).filter((it) => it.mode === size.mode).map((it) => it.node.id);
}

/** Where a drawing's 0,0 is: the Board's own, the place of what a page replaces, beside the page it is another size of, or a free place. */
function anchorOf(drawing: BoardDrawing, size: Size, onBoard: readonly Node[], conversation: BoardConversation, origin: { x: number; y: number }, view: Rect): { x: number; y: number } {
  if (!drawing.kind && inBoardCoordinates(drawing)) return origin;
  const replaced = new Set(drawing.kind ? takenIds(drawing, size, conversation, onBoard) : []);
  const taken = onBoard.map(nodeRect);
  const first = size && onBoard.find((n) => n.id === size.job.pageId);
  return pagePlace(onBoard.filter((n) => replaced.has(n.id)))
    ?? (first ? placeBeside(nodeRect(first), { w: drawing.w ?? 0, h: drawing.h ?? 0 }, taken) : anchorFor(drawing, taken, view));
}

/** The conversation of the Board in Focus: its history, what is being drawn right now, and what the user can do. */
export function useBoardAgent({ boardId, cwd, open, commit, onPointer }: Deps) {
  const flow = useReactFlow();
  const nodes = useStore((s) => s.nodes) as Node[];
  const edges = useStore((s) => s.edges);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const conversation = useBoardConversation(boardId);
  const claude = useChatThread(conversation.threads.claude ?? null);
  const codex = useChatThread(conversation.threads.codex ?? null);
  const [sending, setSending] = useState<BoardTurn | null>(null);
  const [peeked, setPeeked] = useState<string | null>(null);
  const [spot, setSpot] = useState<{ turnId: string; x: number; y: number } | null>(null);
  /** The turn whose page is in its own frame on the Board, so the one it was written in can go. */
  const [settled, setSettled] = useState<string | null>(null);
  const part = useBoardPart();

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
    const list = [...stored, ...(sent ? [sent] : [])].map((turn) => {
      const size = sizeAsked(conversation.jobs, turn.requestId);
      return { ...turn, size, drawing: size ? sizeDrawing(turn.drawing, size.job, size.mode) : turn.drawing };
    });
    const current = list.findLast((turn) => onBoard.has(turn.id))?.id;
    return list.map((turn) => {
      const record = conversation.turns[turn.id];
      const ids = onBoard.get(turn.id) ?? [];
      const versions = record ? versionsOf(conversation.turns, turn.id) : [];
      const status: BoardTurnStatus = turn.phase === "stopped" ? "stopped"
        : !record || !turn.drawing ? null
          : record.unfit ? "unfit"
          : ids.length > 0 ? "on-board"
            : !record.shelf && record.ids.length === 0 ? "expired"
              : record.state === "discarded" ? "undone"
                : record.shelf ? "shelved" : "gone";
      return {
        ...turn, status, ids,
        version: versions.length > 1 ? versions.indexOf(turn.id) + 1 : null,
        current: turn.id === current,
        canUndo: ids.length > 0 && canUndo(conversation.turns, turn.id),
        canReturn: ids.length === 0 && Boolean(record?.shelf),
      };
    });
  }, [stored, sent, conversation, shapes]);

  const newest = turns.at(-1) ?? null;
  const live = newest?.phase === "working" ? newest : null;
  const loading = (Boolean(conversation.threads.claude) && !claude.state && !claude.error) || (Boolean(conversation.threads.codex) && !codex.state && !codex.error);

  // Everything the callbacks and the effects below read at the moment they run.
  const now = useRef({ cwd, open, width, height, origin, turns, selection, commit, onPointer });
  useEffect(() => { now.current = { cwd, open, width, height, origin, turns, selection, commit, onPointer }; });

  const show = useCallback((rect: Rect) => {
    // A page stands on the stage: the camera is there.
    if (boardCompareStore.isShown()) return;
    const target = cameraFor(rect, flow.getViewport(), freeArea(now.current.width, now.current.height, now.current.open));
    if (target) void flow.setViewport(target, { duration: canvasMotionEnabled() ? 420 : 0, ease: canvasEaseOutQuint });
  }, [flow]);

  // A drawing gets its place as soon as its size is known, and the camera goes there.
  const drawing = live?.drawing ?? null;
  const sized = drawing !== null && (drawing.kind || inBoardCoordinates(drawing) ? drawing.shapes.length > 0 : (drawing.w !== null && drawing.h !== null) || drawing.shapes.length > 0);
  const liveId = live?.id ?? null;
  const liveSize = live?.size ?? null;
  useEffect(() => {
    if (!liveId || !drawing || !sized || spot?.turnId === liveId) return;
    const { width: w, height: h, open: isOpen, origin: at } = now.current;
    const free = freeArea(w, h, isOpen);
    const camera = flow.getViewport();
    const view: Rect = { x: (free.x - camera.x) / camera.zoom, y: (free.y - camera.y) / camera.zoom, w: free.w / camera.zoom, h: free.h / camera.zoom };
    const anchor = anchorOf(drawing, liveSize, boardShapeNodes(flow.getNodes(), boardId), boardAgentStore.get(boardId), at, view);
    const box = shapesBounds(drawing.shapes);
    const rect = !drawing.kind && inBoardCoordinates(drawing) && box
      ? { ...box, x: box.x + anchor.x, y: box.y + anchor.y }
      : { ...anchor, w: Math.max(drawing.w ?? 0, box?.w ?? 0), h: Math.max(drawing.h ?? 0, box?.h ?? 0) };
    show(rect);
    setSpot({ turnId: liveId, x: anchor.x, y: anchor.y });
  }, [liveId, liveSize, drawing, sized, spot, flow, boardId, show]);

  // A finished drawing becomes real shapes, once. Also one that finished while the Board was closed.
  useEffect(() => {
    if (!newest || newest.phase !== "done" || !newest.drawing || !isDrawn(newest.drawing) || !board) return;
    const kept = boardAgentStore.get(boardId);
    if (kept.turns[newest.id]) return;
    const onBoard = boardShapeNodes(flow.getNodes(), boardId);
    const removeIds = takenIds(newest.drawing, newest.size, kept, onBoard);
    const free = freeArea(now.current.width, now.current.height, now.current.open);
    const camera = flow.getViewport();
    const anchor = spot?.turnId === newest.id ? spot
      : anchorOf(newest.drawing, newest.size, onBoard, kept, now.current.origin, { x: (free.x - camera.x) / camera.zoom, y: (free.y - camera.y) / camera.zoom, w: free.w / camera.zoom, h: free.h / camera.zoom });
    const replaced = onBoard.filter((n) => removeIds.includes(n.id));
    const makeId = () => crypto.randomUUID();
    const app = newest.drawing.kind
      ? buildPageDraw({ drawing: newest.drawing, boardId, anchor, replaced, board: onBoard, edges: flow.getEdges(), makeId })
      : buildBoardDraw({ drawing: newest.drawing, boardId, anchor, replaced, measure: measureBoardText, makeId });
    if ("error" in app) {
      console.warn("[board-agent] a drawing could not be placed", app.error);
      boardAgentStore.update(boardId, (c) => ({ ...c, turns: { ...c.turns, [newest.id]: { ids: [], state: "discarded", unfit: true } } }));
      return;
    }
    // Recorded first: this effect can run again before the canvas has the new shapes.
    const turnsNow = recordDrawing(kept, newest.id, app.createdIds, app.removeIds, flow.getNodes(), flow.getEdges());
    boardAgentStore.update(boardId, (c) => ({ ...c, turns: turnsNow }));
    if (newest.size) {
      const { job, mode } = newest.size;
      boardAgentStore.patchJob(boardId, job.id, { designs: { ...job.designs, [mode]: { requestId: newest.requestId!, pageId: app.createdIds[0] } } });
    }
    now.current.commit(app, { agentName: BOARD_AGENT_NAME[newest.who] });
    if (newest.drawing.kind) now.current.onPointer();
    setTimeout(() => setSettled(newest.id), PAGE_HANDOVER_MS);
  }, [newest, spot, board, boardId, flow]);

  const select = useCallback((ids: readonly string[]) => {
    if (ids.length > 0) now.current.onPointer();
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

  const change = useCallback((how: typeof undoDrawing, turnId: string) => {
    if (now.current.turns.at(-1)?.phase === "working") return;
    const swap: BoardSwap | null = how(boardAgentStore.get(boardId).turns, turnId, flow.getNodes(), flow.getEdges());
    if (!swap) return;
    setPeeked(null);
    boardAgentStore.update(boardId, (c) => ({ ...c, turns: swap.turns }));
    now.current.commit(swap.application, { agentName: "You" });
    const back = boundsOf(swap.application.nodes.map(nodeRect));
    if (back) show(back);
  }, [boardId, flow, show]);
  const undo = useCallback((turnId: string) => change(undoDrawing, turnId), [change]);
  const restore = useCallback((turnId: string) => change(bringBack, turnId), [change]);

  /** Takes a page off the Board, whichever version of it is there. */
  const discard = useCallback((nodeId: string) => {
    const owner = drawingsOnBoard(boardAgentStore.get(boardId), boardShapeNodes(flow.getNodes(), boardId)).find((d) => d.ids.includes(nodeId));
    if (owner) change(dropDrawing, owner.turnId);
  }, [boardId, flow, change]);

  /** Sends one message. False when it did not go out; the composer keeps the words then. */
  const send = useCallback(async (ask: string, attachments: readonly Attachment[], how?: BoardAskAbout): Promise<boolean> => {
    const { turns: before, cwd: folder } = now.current;
    const selected = how ? [...how.about] : now.current.selection;
    if (before.at(-1)?.phase === "working") return false;
    const runner = boardAgentStore.get(boardId).runner;
    const picked = how ? null : boardPartStore.get();
    const requestId = how?.requestId ?? crypto.randomUUID();
    const turn: BoardTurn = { id: requestId, requestId, who: runner, ask, files: attachments, reading: null, say: "", drawing: null, phase: "working", error: null, startedAt: Date.now() };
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
        part: picked,
        titleOf: (id) => before.find((t) => t.id === id)?.drawing?.title ?? "Drawing",
        elsewhere: before.filter((t) => t.who !== runner).slice(-6).map((t) => t.ask),
      });
      // It went into the message; what comes back should not be drawn under selection frames.
      // A part of a page stays picked: the user watches that part change.
      if (!picked) select([]);
      await sendBoardMessage(threadId, wrapBoardAsk(ask, context, how?.note), requestId, attachments);
      return true;
    } catch (error) {
      setSending({ ...turn, phase: "failed", error: messageOf(error) });
      return false;
    }
  }, [boardId, flow, select]);

  const stop = useCallback(() => {
    const working = now.current.turns.at(-1);
    const threadId = working?.phase === "working" ? boardAgentStore.get(boardId).threads[working.who] : undefined;
    if (threadId) void stopBoardAgent(threadId).catch((error: unknown) => console.warn("[board-agent] could not stop the agent", error));
  }, [boardId]);

  // An earlier version, seen in its place while the pointer is on its row.
  const peek = live ? null : peeked;
  const peekInk = useMemo(() => {
    const shelf = peek ? conversation.turns[peek]?.shelf : undefined;
    return peek && shelf ? { x: 0, y: 0, shapes: shapesOfNodes(shelf.nodes, shelf.edges, { x: 0, y: 0 }), hides: inTheWayOf(conversation.turns, peek, shapes).flatMap((id) => conversation.turns[id].ids), size: null, who: null } : null;
  }, [peek, conversation, shapes]);

  /** The page is written; it stays in sight until its own frame has loaded. */
  const landing = newest?.phase === "done" && newest.drawing?.kind === "page" && spot?.turnId === newest.id && settled !== newest.id ? newest : null;

  return {
    turns, live, landing, loading, selection, shapes, edges, part,
    problem: claude.error ?? codex.error,
    runner: conversation.runner,
    setRunner: useCallback((runner: BoardAgentRunner) => boardAgentStore.setRunner(boardId, runner), [boardId]),
    model: conversation.models?.[conversation.runner] ?? null,
    /** For the agent chosen now; it starts with the next message. */
    setModel: useCallback((pick: BoardModelPick) => boardAgentStore.setModel(boardId, boardAgentStore.get(boardId).runner, pick), [boardId]),
    /** What is seen on the Board but is not on it: the drawing in progress, or an earlier version. `hides` steps back for it. */
    ink: live?.drawing && spot?.turnId === live.id && (live.drawing.kind !== "page" || pageShows(live.drawing.shapes[0]?.text ?? ""))
      ? { x: spot.x, y: spot.y, shapes: live.drawing.shapes, hides: takenIds(live.drawing, live.size, conversation, shapes), size: live.size, who: BOARD_AGENT_NAME[live.who] }
      : landing?.drawing && spot
        ? { x: spot.x, y: spot.y, shapes: landing.drawing.shapes, hides: [], size: landing.size, who: null }
        : peekInk,
    send, stop, undo, restore, discard, peek: setPeeked, select,
  };
}

export type BoardAgent = ReturnType<typeof useBoardAgent>;
