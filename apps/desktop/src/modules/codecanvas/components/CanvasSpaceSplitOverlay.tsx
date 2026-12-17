"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ViewportPortal, useReactFlow, useStore } from "@xyflow/react";
import { frameBoxOf } from "../services/canvas-frame-space";
import {
  liveSplitRows,
  resizeSplit,
  splitDividers,
  swapInSplit,
  type FrameSplit,
  type SplitDivider,
  type SplitRow,
} from "../services/canvas-frame-split";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { canvasSpaceSplitStore, useSpaceSplitPaused } from "../services/canvas-space-split-store";

/**
 * Space Focus split handles: a grip above each pane (drag it onto another pane to swap their places) and a
 * divider in each gap (drag it to resize the two neighbours). Shown only while a Space is in Focus.
 *
 * Pointer events, not HTML5 drag and drop: in the Tauri window the native file-drop handler swallows
 * `dragover`/`drop` (see workspace-shell/services/pane-drag.ts). Nothing is written while the pointer moves:
 * the drag draws a preview here, and the release hands ONE new split to the canvas (canvasSpaceSplitStore),
 * which stores it on the Frame and re-tiles (one undo step). Escape or a lost pointer cancels.
 */
export function CanvasSpaceSplitOverlay() {
  const frameId = useSpaceFocusFrameId();
  const paused = useSpaceSplitPaused();
  return frameId && !paused ? <SplitHandles frameId={frameId} /> : null;
}

type Drag =
  | { kind: "divider"; divider: SplitDivider; start: { x: number; y: number }; delta: number; pointerId: number }
  | { kind: "swap"; id: string; start: { x: number; y: number }; at: { x: number; y: number }; moved: boolean; target: string | null; pointerId: number };

/** Pointer travel (screen px) before a press on a grip becomes a drag. */
const DRAG_SLOP_PX = 4;
const GRIP_W = 44;
const GRIP_H = 12;

function SplitHandles({ frameId }: { frameId: string }) {
  const nodes = useStore((s) => s.nodes);
  const zoom = useStore((s) => s.transform[2]);
  const { screenToFlowPosition } = useReactFlow();
  const rows = useMemo(() => liveSplitRows(nodes, frameId), [nodes, frameId]);
  const dividers = useMemo(() => splitDividers(rows), [rows]);
  const boxes = useMemo(() => {
    const ids = new Set(rows.flatMap((r) => r.slots.flatMap((s) => s.ids)));
    return new Map(nodes.filter((n) => ids.has(n.id)).map((n) => [n.id, frameBoxOf(n)]));
  }, [nodes, rows]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  // Escape cancels a drag in flight (capture, so the Space Focus Esc does not also leave Focus).
  useEffect(() => {
    if (!drag) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      setDrag(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drag]);

  if (boxes.size < 2) return null;

  const begin = (event: ReactPointerEvent<HTMLElement>, next: Drag) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag(next);
  };

  const onMove = (event: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== event.pointerId) return;
    if (d.kind === "divider") {
      const raw = d.divider.kind === "col" ? event.clientX - d.start.x : event.clientY - d.start.y;
      setDrag({ ...d, delta: clampedDelta(rows, d.divider, raw / zoom) });
      return;
    }
    if (!d.moved && Math.hypot(event.clientX - d.start.x, event.clientY - d.start.y) < DRAG_SLOP_PX) return;
    const p = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const target = [...boxes].find(([id, b]) => id !== d.id && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)?.[0] ?? null;
    setDrag({ ...d, at: { x: event.clientX, y: event.clientY }, moved: true, target });
  };

  const onUp = (event: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== event.pointerId) return;
    setDrag(null);
    let split: FrameSplit | null = null;
    if (d.kind === "divider" && Math.abs(d.delta) >= 1) split = resizeSplit(rows, d.divider, d.delta);
    if (d.kind === "swap" && d.target) split = swapInSplit(rows, d.id, d.target);
    if (split) canvasSpaceSplitStore.apply(frameId, split);
  };

  const onCancel = () => setDrag(null);
  const pointerProps = { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onCancel, onLostPointerCapture: onCancel };

  const swapGhost = drag?.kind === "swap" ? boxes.get(drag.id) : undefined;
  const swapTarget = drag?.kind === "swap" && drag.target ? boxes.get(drag.target) : undefined;

  return (
    <ViewportPortal>
      <div className="canvas-space-split" data-dragging={drag ? drag.kind : undefined}>
        {dividers.map((d) => {
          const active = drag?.kind === "divider" && drag.divider.kind === d.kind && drag.divider.row === d.row && drag.divider.index === d.index;
          const shift = active ? drag.delta : 0;
          return (
            <div
              key={`${d.kind}-${d.row}-${d.index}`}
              className="canvas-space-split-divider nopan nodrag nowheel"
              data-axis={d.kind}
              data-active={active ? "true" : undefined}
              role="separator"
              aria-orientation={d.kind === "col" ? "vertical" : "horizontal"}
              aria-label={d.kind === "col" ? "Resize the panes beside this gap" : "Resize the rows beside this gap"}
              style={{
                left: d.x + (d.kind === "col" ? shift : 0),
                top: d.y + (d.kind === "row" ? shift : 0),
                width: d.width,
                height: d.height,
              }}
              onPointerDown={(e) => begin(e, { kind: "divider", divider: d, start: { x: e.clientX, y: e.clientY }, delta: 0, pointerId: e.pointerId })}
              {...pointerProps}
            />
          );
        })}
        {[...boxes].map(([id, b]) => (
          <button
            key={id}
            type="button"
            className="canvas-space-split-grip nopan nodrag nowheel"
            data-active={drag?.kind === "swap" && drag.id === id ? "true" : undefined}
            aria-label="Drag onto another pane to swap places"
            title="Drag onto another pane to swap places"
            style={{ left: b.x + b.w / 2 - GRIP_W / 2, top: b.y - GRIP_H - 2, width: GRIP_W, height: GRIP_H }}
            onPointerDown={(e) => begin(e, { kind: "swap", id, start: { x: e.clientX, y: e.clientY }, at: { x: e.clientX, y: e.clientY }, moved: false, target: null, pointerId: e.pointerId })}
            {...pointerProps}
          />
        ))}
        {swapTarget && <div className="canvas-space-split-target" style={{ left: swapTarget.x, top: swapTarget.y, width: swapTarget.w, height: swapTarget.h }} />}
        {drag?.kind === "swap" && drag.moved && swapGhost && (
          <div
            className="canvas-space-split-ghost"
            style={{
              left: swapGhost.x + (drag.at.x - drag.start.x) / zoom,
              top: swapGhost.y + (drag.at.y - drag.start.y) / zoom,
              width: swapGhost.w,
              height: swapGhost.h,
            }}
          />
        )}
      </div>
    </ViewportPortal>
  );
}

/** How far the divider really moves for a pointer travel of `raw` flow units, after the minimum sizes. */
function clampedDelta(rows: readonly SplitRow[], divider: SplitDivider, raw: number): number {
  const split = resizeSplit(rows, divider, raw);
  if (divider.kind === "row") return split.rows![divider.index] - rows[divider.index].height;
  return split.cols![divider.row][divider.index] - rows[divider.row].slots[divider.index].width;
}
