"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { ViewportPortal, useStore } from "@xyflow/react";
import {
  liveSplitRows,
  resizeSplit,
  splitDividers,
  type FrameSplit,
  type SplitDivider,
  type SplitRow,
} from "../services/canvas-frame-split";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { canvasSpaceSplitStore, useSpaceSplitPaused } from "../services/canvas-space-split-store";

/**
 * Space Focus split handles: a divider in each gap (drag it to resize the two neighbours). Shown only while a
 * Space is in Focus. Moving a pane to another place is a drag of its header (CanvasSpacePaneDrag), which
 * replaced the grip that used to sit above each pane.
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

type Drag = { kind: "divider"; divider: SplitDivider; start: { x: number; y: number }; delta: number; pointerId: number };

function SplitHandles({ frameId }: { frameId: string }) {
  const nodes = useStore((s) => s.nodes);
  const zoom = useStore((s) => s.transform[2]);
  const rows = useMemo(() => liveSplitRows(nodes, frameId), [nodes, frameId]);
  const dividers = useMemo(() => splitDividers(rows), [rows]);
  const paneCount = useMemo(() => rows.reduce((n, r) => n + r.slots.reduce((m, s) => m + s.ids.length, 0), 0), [rows]);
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

  if (paneCount < 2) return null;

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
    const raw = d.divider.kind === "col" ? event.clientX - d.start.x : event.clientY - d.start.y;
    setDrag({ ...d, delta: clampedDelta(rows, d.divider, raw / zoom) });
  };

  const onUp = (event: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== event.pointerId) return;
    setDrag(null);
    const split: FrameSplit | null = Math.abs(d.delta) >= 1 ? resizeSplit(rows, d.divider, d.delta) : null;
    if (split) canvasSpaceSplitStore.apply(frameId, split);
  };

  const onCancel = () => setDrag(null);
  const pointerProps = { onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onCancel, onLostPointerCapture: onCancel };

  return (
    <ViewportPortal>
      <div className="canvas-space-split" data-dragging={drag ? drag.kind : undefined}>
        {dividers.map((d) => {
          const active = drag !== null && drag.divider.kind === d.kind && drag.divider.row === d.row && drag.divider.index === d.index;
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
