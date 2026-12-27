"use client";
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { NodeToolbar, Position, ViewportPortal, useStore } from "@xyflow/react";
import type { BoardCompare } from "../../hooks/useBoardCompare";
import { boardCompareStore, type Side } from "../../services/board-agent/board-compare-store";
import { nodeRect } from "../../services/board-agent/board-shapes";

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
 * The design and the real page in one place: a line to slide between them, or only what differs. Both are pictures of
 * the same browser, so the same thing is drawn the same way.
 *
 * occlusion-exempt: over a page on a Board, and a Board never holds a browser to cover.
 */
export function BoardCompareView({ shown, onFix }: { shown: NonNullable<BoardCompare["shown"]>; onFix: () => void }) {
  const { node, result, look } = shown;
  const box = nodeRect(node);
  const unzoom = `scale(${1 / useStore((s) => s.transform[2])})`;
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
  // A place the card asked for.
  useEffect(() => move(shown.cut), [shown.cut, look]);

  const follow = (event: PointerEvent) => {
    const rect = frame.current!.getBoundingClientRect();
    move(((event.clientX - rect.left) / rect.width) * 100);
  };
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -2, ArrowRight: 2 }[event.key];
    if (event.key === "Escape") boardCompareStore.hide();
    else if (step) move(cut.current + step);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <style>{`.react-flow__node[data-id="${CSS.escape(node.id)}"]{visibility:hidden!important}`}</style>
      <ViewportPortal>
        <div ref={frame} className="board-compare nodrag nopan" data-look={look} style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
          onPointerDown={(event) => {
            if (event.button !== 0 || look !== "slide") return;
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            follow(event);
            line.current?.focus({ preventScroll: true });
          }}
          onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) follow(event); }}
        >
          <div className="board-compare-name" style={{ transform: unzoom }}>Design</div>
          <div className="board-compare-name" data-code style={{ transform: unzoom }}>Your code</div>
          <div className="board-compare-paper">
            <Picture side={result.code} alt="Your code" />
            <div className="board-compare-design"><Picture side={result.design} alt="The design" /></div>
          </div>
          {look === "slide" ? <div ref={line} className="board-compare-line" role="slider" tabIndex={0} aria-label="Design and your code" aria-valuemin={0} aria-valuemax={100} aria-valuenow={50} onKeyDown={onKey}><i style={{ transform: unzoom }} /></div> : null}
        </div>
      </ViewportPortal>
      <NodeToolbar nodeId={node.id} isVisible position={Position.Bottom} offset={16} className="nodrag nopan">
        <div className="board-bar" role="toolbar" aria-label="Compare" onKeyDown={(event) => { if (event.key === "Escape") onKey(event); }}>
          <button type="button" aria-pressed={look === "slide"} onClick={() => boardCompareStore.look("slide")}>Slide</button>
          <button type="button" aria-pressed={look === "difference"} onClick={() => boardCompareStore.look("difference")}>Difference</button>
          <hr />
          {count ? <button type="button" data-main onClick={onFix}>{count === 1 ? "Fix 1 difference" : `Fix ${count} differences`}</button> : null}
          <button type="button" data-main={count === 0 || undefined} onClick={() => boardCompareStore.hide()}>Done</button>
        </div>
      </NodeToolbar>
    </>
  );
}
