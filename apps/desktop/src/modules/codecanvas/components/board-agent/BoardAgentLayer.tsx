"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ViewportPortal, useStore } from "@xyflow/react";
import { ArrowDownToLine, ChevronDown } from "lucide-react";
import { useBoardAgent, type BoardTurnView } from "../../hooks/useBoardAgent";
import { useBoardBuild, type BoardBuild, type BoardCrew } from "../../hooks/useBoardBuild";
import { useBoardExport } from "../../hooks/useBoardExport";
import { useBoardCompare, type BoardCompare } from "../../hooks/useBoardCompare";
import { useSizeDesign, type SizeDesigns } from "../../hooks/useSizeDesign";
import { useDockedOccluder } from "../../hooks/useDockedOccluder";
import type { DrawApplication } from "../../services/agent-draw/canvas-draw-runtime";
import { boardAgentPanelStore, useBoardAgentPanel } from "../../services/board-agent/board-agent-store";
import { fixCount, sizeRows } from "../../services/board-agent/board-compare-sizes";
import { pageToBuild } from "../../services/board-agent/board-build";
import { boardCompareStore, doneOf } from "../../services/board-agent/board-compare-store";
import { sizeName, sizeOfPage, sizePages } from "../../services/board-agent/board-size-design";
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
import { BoardExportView } from "./BoardExportView";
import { BoardJobCard } from "./BoardJobCard";
import { BoardPageFrame } from "./BoardPageFrame";
import { BoardInk, BoardPicture } from "./BoardPicture";
import { BoardSizeCard } from "./BoardSizeCard";
import { BoardSketchBar } from "./BoardSketchBar";

interface Props {
  /** The project folder; null for a project on another machine. */
  cwd: string | null;
  commit: (application: DrawApplication, opts: { agentName: string }) => void;
  /** Puts the pen away: there is something on the Board to point at. */
  onPointer: () => void;
  crew: BoardCrew;
  /** Makes one group of the selection; null when there is nothing to group. */
  onGroup: (() => void) | null;
}

/** The Board agent: its panel, and what it is drawing on the Board right now. Nothing while no Board is in Focus. */
export function BoardAgentLayer(props: Props) {
  useBoardJobWatch();
  const frameId = useSpaceFocusFrameId();
  const isBoard = useStore((s) => (frameId ? s.nodeLookup.get(frameId)?.data?.board === true : false));
  return frameId && isBoard ? <BoardAgentOf key={frameId} boardId={frameId} {...props} /> : null;
}

function BoardAgentOf({ boardId, crew, onGroup, ...deps }: Props & { boardId: string }) {
  const panel = useBoardAgentPanel();
  const open = panel.boardId === boardId && panel.open;
  const agent = useBoardAgent({ boardId, open, ...deps });
  const nodes = useStore((s) => s.nodes);
  const jobs = useBoardJobs(boardId);
  const chosen = agent.shapes.filter((n) => n.selected);
  const page = pageToBuild(chosen);
  const build = useBoardBuild({ boardId, cwd: deps.cwd, page, nodes, crew });
  const compare = useBoardCompare({ boardId, cwd: deps.cwd, jobs, nodes });
  const sizes = useSizeDesign({ boardId, cwd: deps.cwd, open, jobs, agent, compare, nodes });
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
  const { shown } = compare;
  const picture = useBoardExport({ agent, chosen, blocked: shown !== null, onPointer: deps.onPointer });
  const pages = shown ? [shown.node.id, ...sizePages(shown.job, nodes).map((it) => it.node.id)] : [];
  // What changes on the stage is seen there, not beside it too.
  const ink = agent.ink && shown && (agent.ink.size || agent.ink.hides.some((id) => pages.includes(id))) ? null : agent.ink;
  // A page for one more size goes to the agent that built the first one.
  const other = page ? sizeOfPage(jobs, page.id) : null;
  const wanted = new Set(open ? pointed : []);
  const around = boundsOf(agent.shapes.filter((n) => wanted.has(n.id)).map(nodeRect));
  const sketch = chosen.length > 1 && !agent.live && !chosen.some((n) => n.dragging || isPageNode(n)) ? chosen.map((n) => n.id) : null;
  // Not while a part of it is picked: then the talk is about that part.
  const ready = page && !pages.includes(page.id) && build.possible && (!other || sizes.blocked(other.job) === null) && !build.adding && !agent.live && !agent.part && !page.dragging && !page.resizing ? [page.id] : null;
  // Pages, or pages and drawings: what works for any selection.
  const several = !sketch && !shown && !agent.live && !agent.part && (chosen.length > 1 || (page && !build.possible)) && !chosen.some((n) => n.dragging || n.resizing) ? chosen.map((n) => n.id) : null;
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
      {sketch && !picture.on ? <BoardSketchBar ids={sketch} name="Sketch" next="Make it real" onNext={() => { boardAgentPanelStore.setOpen(true); void agent.send("Make it real", []); }} onChange={ask} onExport={picture.toggle} /> : null}
      {ready && !picture.on ? <BoardSketchBar ids={ready} name="Page" next={<><ArrowDownToLine size={14} aria-hidden="true" />Add to project</>} onNext={() => { if (other) void sizes.add(other.job, other.mode); else build.start(); ask(); }} onChange={ask} onExport={picture.toggle} /> : null}
      {several && !picture.on ? <BoardSketchBar ids={several} name="Selection" next={null} onGroup={onGroup} onExport={picture.toggle} /> : null}
      {picture.on ? <BoardExportView {...picture.on} boardId={boardId} cwd={deps.cwd} open={open} onClose={picture.close} /> : null}
      {shown ? <BoardCompareView shown={shown} pages={pages} open={open} onFix={() => void compare.fix(shown.job)} onAgain={() => compare.start(shown.job, shown.result.url)} acts={{
        stageOf: (mode) => sizes.stage(shown.job, mode),
        onDesign: sizes.occupied ? null : () => sizes.ask(shown.job, shown.mode),
        onDiscard: () => sizes.discard(shown.job, shown.mode),
        onAdd: () => void sizes.add(shown.job, shown.mode),
        blocked: sizes.blocked(shown.job),
      }} /> : null}
      {open && host ? createPortal(<Panel agent={agent} build={build} compare={compare} sizes={sizes} jobs={jobs} onGo={crew.go} onPoint={setPointed} />, host) : null}
    </>
  );
}

function Panel({ agent, build, compare, sizes, jobs, onGo, onPoint }: { agent: ReturnType<typeof useBoardAgent>; build: BoardBuild; compare: BoardCompare; sizes: SizeDesigns; jobs: readonly BoardJobView[]; onGo: (agentId: string) => void; onPoint: (ids: readonly string[]) => void }) {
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

  // The job goes on in the row of the size that was sent last; its first row then tells only that it was built.
  const inJob = new Set<string>();
  const rowsOf = (job: BoardJobView): Array<{ at: number; job: BoardJobView; ask?: string; fold?: "head" | "past" }> => {
    const mine = turns.filter((turn) => turn.size?.job.id === job.id);
    const sentAt = (turn: BoardTurnView) => (sizes.stage(job, turn.size!.mode).state === "sent" ? job.designs?.[turn.size!.mode]?.sentAt ?? 0 : 0);
    const last = mine.reduce<BoardTurnView | null>((best, turn) => (sentAt(turn) > (best ? sentAt(best) : 0) ? turn : best), null);
    const newest = mine.at(-1);
    const state = newest ? sizes.stage(job, newest.size!.mode).state : "none";
    const result = doneOf(compare.of(job).result);
    const calm = !result || fixCount(sizeRows(result, job)) === 0;
    const fold = newest && newest !== last && calm && job.doneAt && (state === "draw" || state === "ready") ? "head" as const : undefined;
    if (!last) return [{ at: job.at, job, fold }];
    inJob.add(last.id);
    return [{ at: job.at, job, fold: "past" }, { at: last.startedAt, job, ask: last.ask, fold }];
  };
  const jobRows = jobs.flatMap(rowsOf);
  const sizeCard = ({ job: { id }, mode }: NonNullable<BoardTurnView["size"]>) => {
    const job = jobs.find((it) => it.id === id)!;
    const over = compare.shown?.job.id === id && compare.shown.mode === mode;
    return {
      stage: sizes.stage(job, mode), blocked: sizes.blocked(job),
      risk: sizes.riskOf(job), onAdd: () => void sizes.add(job, mode), onDiscard: () => sizes.discard(job, mode),
      onShow: !over && doneOf(compare.of(job).result) ? () => boardCompareStore.show(id, mode, null) : null,
    };
  };
  const staged = compare.shown ? sizes.stage(compare.shown.job, compare.shown.mode) : null;
  const target = staged?.state === "ready" ? { id: staged.node.id, name: sizeName(compare.shown!.mode) } : null;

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
        {[...turns.filter((turn) => !inJob.has(turn.id)).map((turn) => ({ at: turn.startedAt, turn })), ...jobRows].sort((a, b) => a.at - b.at).map((one) => ("job" in one
          ? <BoardJobCard key={`${one.job.id} ${one.at}`} job={one.job} ask={one.ask} fold={one.fold} compare={compare.of(one.job)} onGo={onGo} onCompare={(url) => compare.start(one.job, url)} onFix={() => void compare.fix(one.job)}
            shown={compare.shown?.job.id === one.job.id ? compare.shown : null} onShow={(mode, pick, state) => boardCompareStore.show(one.job.id, mode, pick, state)} />
          : one.turn.size ? <BoardSizeCard key={one.turn.requestId ?? one.turn.id} turn={{ ...one.turn, size: one.turn.size }} {...sizeCard(one.turn.size)} onReturn={restoreAndReturn} />
          : <BoardAgentTurn key={one.turn.requestId ?? one.turn.id} turn={one.turn} onUndo={undoAndReturn} onReturn={restoreAndReturn} onPeek={peek} onPick={pick} onPoint={onPoint} />
        ))}
        {agent.problem ? <p className="board-composer-problem" role="alert">{`The conversation could not be opened: ${agent.problem}`}</p> : null}
      </div>
      <BoardAgentComposer agent={agent} build={build} target={target} inputRef={inputRef} onDropping={setDropping} onFiles={setWithFiles} />
    </section>
    </>
  );
}
