"use client";
import { useEffect, useRef, type PointerEvent } from "react";
import { NodeToolbar, Position, ViewportPortal, useStore } from "@xyflow/react";
import { Check, RotateCw } from "lucide-react";
import type { BoardCompare } from "../../hooks/useBoardCompare";
import { boardCompareStore, type Side } from "../../services/board-agent/board-compare-store";
import { isEditableCanvasKeyTarget } from "../../services/canvas-keyboard-guard";
import { nodeRect } from "../../services/board-agent/board-shapes";
import { BoardCompareMarks } from "./BoardCompareMarks";

function Picture({ side, alt }: { side: Side; alt: string }) {
  return (
    <div className="board-compare-side" style={{ background: side.page.paper }}>
      {side.pictures.map((url, i) => (
        // eslint-disable-next-line @next/next/no-img-element -- an object URL, nothing for next/image to optimise
        <img key={url} src={url} alt={i === 0 ? alt : ""} draggable={false} />
      ))}
    </div>
  );
}

/**
 * The design and the real page in one place: a line to slide between them, or the real page with what differs marked.
 * Both are pictures of the same browser, so the same thing is drawn the same way.
 *
 * occlusion-exempt: over a page on a Board, and a Board never holds a browser to cover.
 */
export function BoardCompareView({ shown, onFix, onAgain }: { shown: NonNullable<BoardCompare["shown"]>; onFix: () => void; onAgain: () => void }) {
  const { node, result, look, pick, busy } = shown;
  const box = nodeRect(node);
  const zoom = useStore((s) => s.transform[2]);
  const unzoom = `scale(${1 / zoom})`;
  const frame = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const cut = useRef(50);
  const count = result.differences.length;

  // Straight to the page: a drag must not render on every frame.
  const move = (to: number) => {
    cut.current = Math.max(0, Math.min(100, to));
    frame.current?.style.setProperty("--cut", `${cut.current}%`);
    line.current?.setAttribute("aria-valuenow", String(Math.round(cut.current)));
  };
  // The line is new each time it is there; the place the user left it at is not.
  useEffect(() => move(cut.current), [look]);

  const follow = (event: PointerEvent) => {
    const rect = frame.current!.getBoundingClientRect();
    move(((event.clientX - rect.left) / rect.width) * 100);
  };
  const onKey = (event: globalThis.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === "Escape") {
      if (pick === null) boardCompareStore.hide();
      else boardCompareStore.pick(null);
    } else if (step && look === "slide" && !busy) move(cut.current + step * 2);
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
      if (!at || at === document.body || at.closest(".react-flow")) onKey(event);
    };
    window.addEventListener("keydown", hear, true);
    return () => window.removeEventListener("keydown", hear, true);
  });

  return (
    <>
      <style>{`.react-flow__node[data-id="${CSS.escape(node.id)}"]{visibility:hidden!important}`}</style>
      <ViewportPortal>
        <div ref={frame} className="board-compare nodrag nopan" data-own-arrows="" data-look={look} style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.stopPropagation();
            if (look !== "slide" || busy) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            follow(event);
            line.current?.focus({ preventScroll: true });
          }}
          onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event); }}
        >
          {look === "slide" ? <div className="board-compare-name" style={{ transform: unzoom }}>Design</div> : null}
          <div className="board-compare-name" data-code data-alone={look !== "slide" || undefined} style={{ transform: unzoom }}>Your code</div>
          {look !== "slide" && count === 0 ? <div className="board-compare-name" data-same style={{ transform: unzoom }}><Check size={14} strokeWidth={2.6} aria-hidden="true" />Same as the design</div> : null}
          <div className="board-compare-paper" onClick={look === "slide" ? undefined : () => boardCompareStore.pick(null)}>
            <Picture side={result.code} alt="Your code" />
            {look === "slide" ? <div className="board-compare-design"><Picture side={result.design} alt="The design" /></div> : null}
            {busy ? <div className="board-compare-scan" /> : null}
          </div>
          {busy ? null : look === "slide" ? (
            <div ref={line} className="board-compare-line" role="slider" tabIndex={0} aria-label="Design and your code" aria-valuemin={0} aria-valuemax={100} aria-valuenow={50}><i style={{ transform: unzoom }} /></div>
          ) : <BoardCompareMarks differences={result.differences} pick={pick} w={box.w} h={box.h} zoom={zoom} />}
        </div>
      </ViewportPortal>
      <NodeToolbar nodeId={node.id} isVisible position={Position.Bottom} offset={16} className="nodrag nopan">
        <div className="board-bar" role="toolbar" aria-label="Compare">
          {busy ? <span role="status">Comparing again…</span> : <>
            <button type="button" aria-pressed={look === "slide"} onClick={() => boardCompareStore.look("slide")}>Slide</button>
            <button type="button" aria-pressed={look === "differences"} onClick={() => boardCompareStore.look("differences")}>Differences{count ? <em>{count}</em> : null}</button>
            <hr />
            {count ? <button type="button" data-main onClick={onFix}>{count === 1 ? "Fix it" : "Fix all"}</button> : null}
            <button type="button" data-icon aria-label="Compare again" title="Compare again" onClick={onAgain}><RotateCw size={15} aria-hidden="true" /></button>
            <button type="button" data-main={count === 0 || undefined} onClick={() => boardCompareStore.hide()}>Done</button>
          </>}
        </div>
      </NodeToolbar>
    </>
  );
}
