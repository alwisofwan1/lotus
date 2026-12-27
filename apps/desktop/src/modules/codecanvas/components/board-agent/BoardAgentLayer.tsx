"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ViewportPortal, useStore } from "@xyflow/react";
import { ArrowDownToLine, ChevronDown } from "lucide-react";
import { useBoardAgent, type BoardTurnView } from "../../hooks/useBoardAgent";
import { useBoardBuild, type BoardBuild, type BoardCrew } from "../../hooks/useBoardBuild";
import { useBoardCompare, type BoardCompare } from "../../hooks/useBoardCompare";
import { useDockedOccluder } from "../../hooks/useDockedOccluder";
import type { DrawApplication } from "../../services/agent-draw/canvas-draw-runtime";
import { boardAgentPanelStore, useBoardAgentPanel } from "../../services/board-agent/board-agent-store";
import { pageToBuild } from "../../services/board-agent/board-build";
import { boardCompareStore } from "../../services/board-agent/board-compare-store";
import { useBoardJobs, useBoardJobWatch, type BoardJobView } from "../../services/board-agent/board-job-watch";
import { isPageNode } from "../../services/board-agent/board-page-draw";
import { boundsOf, nodeRect, resolveArrows } from "../../services/board-agent/board-shapes";
import { BOARD_STARTERS } from "../../services/board-agent/board-starters";
import { isEditableCanvasKeyTarget } from "../../services/canvas-keyboard-guard";
import { canvasMotionEnabled } from "../../services/canvas-motion";
import { useSpaceFocusFrameId } from "../../services/canvas-space-focus-store";
import { jumpLabelsStore } from "../../services/jump-labels-store";
import { BoardAgentComposer } from "./BoardAgentComposer";
import { BoardAgentTurn } from "./BoardAgentTurn";
import { BoardCompareView } from "./BoardCompareView";
import { BoardJobCard } from "./BoardJobCard";
import { BoardPageFrame } from "./BoardPageFrame";
import { BoardInk, BoardPicture } from "./BoardPicture";
import { BoardSketchBar } from "./BoardSketchBar";

interface Props {
  /** The project folder; null for a project on another machine. */
  cwd: string | null;
  commit: (application: DrawApplication, opts: { agentName: string }) => void;
  /** Puts the pen away: there is something on the Board to point at. */
  onPointer: () => void;
  crew: BoardCrew;
}

/** The Board agent: its panel, and what it is drawing on the Board right now. Nothing while no Board is in Focus. */
export function BoardAgentLayer(props: Props) {
  useBoardJobWatch();
  const frameId = useSpaceFocusFrameId();
  const isBoard = useStore((s) => (frameId ? s.nodeLookup.get(frameId)?.data?.board === true : false));
  return frameId && isBoard ? <BoardAgentOf key={frameId} boardId={frameId} {...props} /> : null;
}

function BoardAgentOf({ boardId, crew, ...deps }: Props & { boardId: string }) {
  const panel = useBoardAgentPanel();
  const open = panel.boardId === boardId && panel.open;
  const agent = useBoardAgent({ boardId, open, ...deps });
  const nodes = useStore((s) => s.nodes);
  const jobs = useBoardJobs(boardId);
  const chosen = agent.shapes.filter((n) => n.selected);
  const page = pageToBuild(chosen);
  const build = useBoardBuild({ boardId, cwd: deps.cwd, page, nodes, crew });
  const compare = useBoardCompare({ boardId, cwd: deps.cwd, jobs, nodes });
  const [pointed, setPointed] = useState<readonly string[]>([]);

  useEffect(() => {
    boardAgentPanelStore.enter(boardId);
    return () => boardAgentPanelStore.leave(boardId);
  }, [boardId]);

  const attention = agent.live !== null;
  useEffect(() => boardAgentPanelStore.setAttention(attention), [attention]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "i" || event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (isEditableCanvasKeyTarget(event.target) || jumpLabelsStore.snapshot() !== null) return;
      event.preventDefault();
      boardAgentPanelStore.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Beside the canvas, not in it: a drawing tool lays its capture over all of React Flow, the panel included.
  const host = useStore((s) => s.domNode?.parentElement ?? null);
  const { ink } = agent;
  const wanted = new Set(open ? pointed : []);
  const around = boundsOf(agent.shapes.filter((n) => wanted.has(n.id)).map(nodeRect));
  const sketch = chosen.length > 1 && !agent.live && !chosen.some((n) => n.dragging || isPageNode(n)) ? chosen.map((n) => n.id) : null;
  // Not while a part of it is picked: then the talk is about that part.
  const ready = page && compare.shown?.node.id !== page.id && build.possible && !build.adding && !agent.live && !agent.part && !page.dragging && !page.resizing ? [page.id] : null;
  const ask = () => { boardAgentPanelStore.setOpen(true); host?.querySelector<HTMLTextAreaElement>(".board-composer textarea")?.focus(); };
  const inkPage = ink?.shapes.find((s) => s.k === "page");
  const last = ink ? resolveArrows(ink.shapes).at(-1) : null;
  return (
    <>
      {/* What a new or an earlier version takes the place of steps back while that one is seen. By id, so a remounted node keeps it. */}
      {ink?.hides.length ? <style>{`${ink.hides.map((id) => `.react-flow__node[data-id="${CSS.escape(id)}"]`).join(",")}{opacity:.08!important}`}</style> : null}
      <ViewportPortal>
        {around ? <div className="board-pointed" style={{ transform: `translate(${around.x - 8}px, ${around.y - 8}px)`, width: around.w + 16, height: around.h + 16 }} /> : null}
        {ink ? (
          <div className="board-live" style={{ transform: `translate(${ink.x}px, ${ink.y}px)` }}>
            <svg width="1" height="1" aria-hidden="true"><BoardInk shapes={ink.shapes} /></svg>
            {inkPage ? <div className="board-page board-page-live" style={{ left: inkPage.x, top: inkPage.y, width: inkPage.w, height: inkPage.h }}><BoardPageFrame html={inkPage.text ?? ""} title={inkPage.title ?? "Page"} /></div> : null}
            {ink.who ? (
              <div className="board-cursor" style={{ transform: `translate(${last ? last.x + last.w : 0}px, ${last ? last.y + last.h : 0}px)` }}>
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3l7 18 2.6-7.4L21 11z" /></svg>
                <b>{ink.who}</b>
              </div>
            ) : null}
          </div>
        ) : null}
      </ViewportPortal>
      {sketch ? <BoardSketchBar ids={sketch} name="Sketch" next="Make it real" onNext={() => { boardAgentPanelStore.setOpen(true); void agent.send("Make it real", []); }} onChange={ask} /> : null}
      {ready ? <BoardSketchBar ids={ready} name="Page" next={<><ArrowDownToLine size={14} aria-hidden="true" />Add to project</>} onNext={() => { build.start(); ask(); }} onChange={ask} /> : null}
      {compare.shown ? <BoardCompareView shown={compare.shown} open={open} onFix={() => void compare.fix(compare.shown!.job)} onAgain={() => compare.start(compare.shown!.job, compare.shown!.result.url)} /> : null}
      {open && host ? createPortal(<Panel agent={agent} build={build} compare={compare} jobs={jobs} onGo={crew.go} onPoint={setPointed} />, host) : null}
    </>
  );
}

function Panel({ agent, build, compare, jobs, onGo, onPoint }: { agent: ReturnType<typeof useBoardAgent>; build: BoardBuild; compare: BoardCompare; jobs: readonly BoardJobView[]; onGo: (agentId: string) => void; onPoint: (ids: readonly string[]) => void }) {
  const panelRef = useRef<HTMLElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useDockedOccluder(panelRef);
  const { turns, select, send, undo, restore, peek } = agent;
  const [dropping, setDropping] = useState(false);
  const [withFiles, setWithFiles] = useState(false);

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      onPoint([]);
      peek(null);
    };
  }, [onPoint, peek]);

  const { adding } = build;
  useEffect(() => { if (adding) inputRef.current?.focus(); }, [adding]);

  // A part was picked on the page: the next thing is to say what should change.
  const partKey = agent.part ? `${agent.part.nodeId}/${agent.part.path.join(".")}` : null;
  useEffect(() => { if (partKey) inputRef.current?.focus(); }, [partKey]);

  // The panel is as tall as what is in it, and glides to a new height.
  const glide = useRef<{ height: number; animation: Animation | null }>({ height: 0, animation: null });
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const { height: kept, animation } = glide.current;
    const from = animation?.playState === "running" ? panel.offsetHeight : kept;
    animation?.cancel();
    const to = panel.offsetHeight;
    glide.current = {
      height: to,
      animation: from && from !== to && canvasMotionEnabled() ? panel.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 300, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }) : null,
    };
  });

  // Follow the newest turn, unless the user scrolled up to read.
  const following = useRef(true);
  const newestId = `${turns.at(-1)?.id}/${jobs.at(-1)?.id}`;
  useLayoutEffect(() => { following.current = true; }, [newestId]);
  useLayoutEffect(() => {
    if (following.current && threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  });

  const pick = useCallback((turn: BoardTurnView) => {
    select(turn.ids);
    inputRef.current?.focus();
  }, [select]);
  // The button that was pressed goes away; without this the keyboard would be left on nothing.
  const undoAndReturn = useCallback((turnId: string) => {
    undo(turnId);
    onPoint([]);
    inputRef.current?.focus();
  }, [undo, onPoint]);
  const restoreAndReturn = useCallback((turnId: string) => {
    restore(turnId);
    inputRef.current?.focus();
  }, [restore]);

  return (
    <>
    {dropping ? <div className="board-drop" aria-hidden="true" /> : null}
    <section ref={panelRef} className="board-agent nodrag nopan nowheel" aria-label="Board agent">
      <button type="button" className="board-round board-agent-close" aria-label="Close" title="Close" onClick={() => boardAgentPanelStore.setOpen(false)}><ChevronDown size={16} /></button>
      <div ref={threadRef} className="board-thread" role="log" onScroll={(event) => {
        const el = event.currentTarget;
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}>
        {turns.length === 0 && jobs.length === 0 && !agent.loading ? (
          <div className="board-starters">
            <h3>{withFiles ? "Draw from your file" : "What should we draw?"}</h3>
            {withFiles ? null : <p>Describe it, or drop a document to draw from.</p>}
            {withFiles ? null : <div>
              {BOARD_STARTERS.map((starter) => (
                <button key={starter.title} type="button" onClick={() => { void send(starter.ask, []); inputRef.current?.focus(); }}>
                  <BoardPicture shapes={starter.shapes} frame={{ x: -30, y: -10, w: 700, h: 420 }} />
                  {starter.title}
                </button>
              ))}
            </div>}
          </div>
        ) : null}
        {[...turns.map((turn) => ({ at: turn.startedAt, turn })), ...jobs.map((job) => ({ at: job.at, job }))].sort((a, b) => a.at - b.at).map((one) => ("job" in one
          ? <BoardJobCard key={one.job.id} job={one.job} compare={compare.of(one.job)} onGo={onGo} onCompare={(url) => compare.start(one.job, url)} onFix={() => void compare.fix(one.job)}
            shown={compare.shown?.job.id === one.job.id ? compare.shown : null} onShow={(mode, pick) => boardCompareStore.show(one.job.id, mode, pick)} />
          : <BoardAgentTurn key={one.turn.requestId ?? one.turn.id} turn={one.turn} onUndo={undoAndReturn} onReturn={restoreAndReturn} onPeek={peek} onPick={pick} onPoint={onPoint} />
        ))}
        {agent.problem ? <p className="board-composer-problem" role="alert">{`The conversation could not be opened: ${agent.problem}`}</p> : null}
      </div>
      <BoardAgentComposer agent={agent} build={build} inputRef={inputRef} onDropping={setDropping} onFiles={setWithFiles} />
    </section>
    </>
  );
}
