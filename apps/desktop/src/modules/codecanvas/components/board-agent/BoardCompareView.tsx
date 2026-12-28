"use client";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { ViewportPortal, useStore } from "@xyflow/react";
import { ChevronsLeftRight } from "lucide-react";
import type { DeviceMode } from "@/lib/browser-viewport";
import type { Box } from "../../services/board-agent/board-compare";
import type { BoardCompare } from "../../hooks/useBoardCompare";
import { useCompareFlight } from "../../hooks/useCompareFlight";
import { saysOf } from "../../services/board-agent/board-compare-sizes";
import { boardCompareStore } from "../../services/board-agent/board-compare-store";
import { isEditableCanvasKeyTarget } from "../../services/canvas-keyboard-guard";
import { nodeRect } from "../../services/board-agent/board-shapes";
import type { SizeStage } from "../../hooks/useSizeDesign";
import { BoardCompareMarks } from "./BoardCompareMarks";
import { BoardComparePointers, BoardCompareStates } from "./BoardCompareStates";
import { BoardCompareShelf, Picture, sideOf, type SizeActs } from "./BoardCompareShelf";
import { BoardSizePage } from "./BoardSizePage";

/**
 * The real page in the place of its design, with what is wrong marked; at the design's own size a line brings the
 * design over it. Both are pictures of the same browser, so the same thing is drawn the same way.
 *
 * occlusion-exempt: over a page on a Board, and a Board never holds a browser to cover.
 */
export function BoardCompareView({ shown, pages, acts, open, onFix, onAgain }: { /** The designs of this page on the Board: they step back. */ pages: readonly string[]; acts: SizeActs; shown: NonNullable<BoardCompare["shown"]>; open: boolean; onFix: () => void; onAgain: () => void }) {
  const { node, result, mode, pick, busy } = shown;
  // A new design can be longer than the window it is for.
  const rows = shown.rows.map((row) => {
    const at = acts.stageOf(row.mode);
    return at.state === "ready" ? { ...row, h: nodeRect(at.node).h } : row;
  });
  const design = nodeRect(node);
  const rest = rows.find((it) => it.mode === mode && it.state === "rest" && it.read) ?? rows.find((it) => it.own)!;
  /** The same size with the mouse on it. */
  const over = rows.find((it) => it.mode === rest.mode && it.state === "hover");
  const row = shown.state === "hover" && over?.read ? over : rest;
  const hover = row === over ? result.hover : null;
  const stage: SizeStage = hover ? { state: "none" } : acts.stageOf(row.mode);
  const [drawing, ready] = [stage.state === "draw", stage.state === "ready"];
  const drawn = hover ? hover.design : row.own ? result.design : result.sizes.find((it) => it.mode === row.mode)?.design;
  const side = sideOf(result, row)!;
  const under = sideOf(result, rest)!;
  // Another size stands where the design stands, in its own pixels.
  const box = { x: design.x + (design.w - row.w) / 2, y: design.y, w: row.w, h: row.h };
  const count = row.problems.length;
  const lined = (row.design || ready) && !drawing && pick === null && !busy;
  const zoom = useStore((s) => s.transform[2]);
  const frame = useRef<HTMLDivElement>(null);
  const shelf = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const cut = useRef(0);
  useCompareFlight({ frame, shelf, mode: row.mode, box, open });

  // A longer page than the window: it scrolls, and goes to the problem the user picks.
  const end = Math.max(0, (side.page.height ?? 0) - box.h);
  const key = `${row.mode} ${row.state} ${pick}`;
  const [scroll, setScroll] = useState<{ key: string; tops: Partial<Record<DeviceMode, number>> }>({ key: "", tops: {} });
  if (scroll.key !== key) {
    const was = scroll.tops[row.mode];
    // A size opens at its first problem, else one far down would not be seen.
    const place = row.problems[pick ?? (was === undefined ? 0 : -1)]?.places[0];
    const seen = was ?? 0;
    const inView = !place || (place[1] >= seen && place[1] + place[3] <= seen + box.h);
    setScroll({ key, tops: { ...scroll.tops, [row.mode]: inView ? seen : Math.max(0, Math.min(end, place[1] - box.h / 3)) } });
  }
  const top = Math.min(scroll.tops[row.mode] ?? 0, end);
  const seen = top === 0 ? row.problems : row.problems.map((it) => ({ ...it, places: it.places.map(([x, y, w, h]): Box => [x, y - top, w, h]) }));

  // Straight to the page: a drag must not render on every frame.
  const move = (to: number) => {
    cut.current = Math.max(0, Math.min(100, to));
    frame.current?.style.setProperty("--c", String(cut.current));
    line.current?.setAttribute("aria-valuenow", String(Math.round(cut.current)));
  };
  // With something to show, the line waits at the edge; else it stands in the middle, as the proof.
  // A new design is what one came to see: it is all there first.
  const start = ready ? 100 : count > 0 ? 0 : 50;
  useLayoutEffect(() => move(start), [row.mode, row.state, start, result]);
  // The line is new each time it is there; the place the user left it at is not.
  useLayoutEffect(() => move(cut.current), [lined]);

  const follow = (event: PointerEvent) => {
    const rect = frame.current!.getBoundingClientRect();
    move(((event.clientX - rect.left) / rect.width) * 100);
  };
  const onKey = (event: globalThis.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const size = /^[1-3]$/.test(event.key) ? rows.filter((it) => it.state === "rest")[Number(event.key) - 1] : undefined;
    if (event.key === "Escape") {
      if (pick === null) boardCompareStore.hide();
      else boardCompareStore.pick(null);
    } else if (size) {
      if (size.read) boardCompareStore.show(shown.job.id, size.mode, null, shown.state);
    } else if (step && lined) move(cut.current + step * 2);
    else if (step && pick !== null) boardCompareStore.pick((pick + step + count) % count);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  // On the window: WebKit gives a pressed button no focus, so the keys would go to the canvas under it.
  useEffect(() => {
    const hear = (event: globalThis.KeyboardEvent) => {
      const at = event.target instanceof Element ? event.target : null;
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableCanvasKeyTarget(at)) return;
      if (!at || at === document.body || at.closest(".react-flow, .board-job")) onKey(event);
    };
    window.addEventListener("keydown", hear, true);
    return () => window.removeEventListener("keydown", hear, true);
  });

  return (
    <>
      <style>{`${pages.map((id) => `.react-flow__node[data-id="${CSS.escape(id)}"]`).join(",")}{visibility:hidden!important}`}</style>
      <ViewportPortal>
        <div ref={frame} className={`board-compare nodrag nopan${end > 0 ? " nowheel" : ""}`} data-own-arrows="" style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h, "--u": 1 / zoom } as CSSProperties}
          onPointerDown={(event) => { if (event.button === 0) event.stopPropagation(); }}
          onWheel={(event) => { if (end > 0 && !event.ctrlKey) setScroll({ ...scroll, tops: { ...scroll.tops, [row.mode]: Math.max(0, Math.min(end, top + event.deltaY / zoom)) } }); }}
        >
          <div className="board-compare-name" style={{ width: box.w * zoom }}>
            <b>{rest.name}</b><small>{rest.w}</small>
            {busy ? null : <i aria-hidden="true" />}
            {busy ? null : drawing || ready ? <span data-new>{drawing ? "New design" : "New design, not in your project yet"}</span> : <span data-bad={count > 0 || undefined}>{saysOf(row)}{hover || row.design || !row.read || count > 0 ? "" : ". No design yet"}</span>}
            {over ? <BoardCompareStates rows={[rest, over]} now={row} busy={busy} onState={(state) => boardCompareStore.show(shown.job.id, rest.mode, null, state)} /> : null}
          </div>
          <div className="board-compare-paper" style={{ background: side.page.paper || "#fff" }} onClick={() => boardCompareStore.pick(null)}>
            <div className="board-compare-page" style={{ transform: `translateY(${-top}px)`, height: side.page.height }}>
              <Picture side={under} alt={hover ? "" : "Your code"} />
              {/* Always there, so the look changes softly and never through a white frame. */}
              {over?.read && result.hover ? <div className="board-compare-hover" data-on={hover ? "" : undefined}><Picture side={result.hover.code} alt={hover ? "Your code" : ""} /></div> : null}
            </div>
            {(drawing || ready) && !busy ? <BoardSizePage key={row.mode} html={stage.state === "none" ? "" : stage.html} writing={drawing} />
              : lined && drawn ? <div className="board-compare-design"><Picture side={drawn} alt="The design" /></div> : null}
            {busy ? <i className="board-compare-scan" /> : null}
          </div>
          {hover && !busy ? <BoardComparePointers spots={hover.spots} lit={pick === null ? null : row.problems[pick]?.places ?? []} top={top} h={box.h} zoom={zoom} /> : null}
          {busy || drawing ? null : <div className="board-compare-marks" data-cut={lined || undefined}><BoardCompareMarks differences={seen} from={row.from} pick={pick} onAsk={() => boardCompareStore.ask(shown.job.id, row.mode, pick!)} w={box.w} h={box.h} zoom={zoom} /></div>}
          {lined ? (
            <div ref={line} className="board-compare-line" role="slider" tabIndex={0} aria-label="Drag to see the design" title="Drag to see the design" aria-valuemin={0} aria-valuemax={100} aria-valuenow={start}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                event.currentTarget.focus({ preventScroll: true });
              }}
              onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event); }}
            >
              <i><ChevronsLeftRight size={16} strokeWidth={2.4} aria-hidden="true" /></i>
              <b data-design>{ready ? "New design" : "Design"}</b><b>{ready ? "Your page now" : "Your code"}</b>
            </div>
          ) : null}
        </div>
      </ViewportPortal>
      <BoardCompareShelf shown={{ ...shown, rows }} mode={row.mode} top={top} open={open} ref={shelf} acts={acts} onFix={onFix} onAgain={onAgain} />
    </>
  );
}
