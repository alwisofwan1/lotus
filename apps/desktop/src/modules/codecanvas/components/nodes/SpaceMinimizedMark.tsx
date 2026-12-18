"use client";
import { useLayoutEffect, useRef } from "react";
import { useStore, type Node } from "@xyflow/react";
import { minimizedIn, paneLabel } from "../../services/canvas-space-minimize";
import { spaceChipFaces } from "../../services/canvas-space-minimize-store";
import { restoreFromOverview } from "../../services/canvas-space-restore-from-overview";
import { ChipBadge, paintChipFace } from "../CanvasSpaceThumb";

const MINI_W = 30;
const MINI_H = 17;
const NONE: readonly string[] = [];

/**
 * The minimized panes of `frameId`, only when `on`. The selector returns a joined string, so a Frame re-renders
 * only when its list changes, never on a pan or another node's move.
 */
export function useSpaceMinimizedIds(frameId: string, on: boolean): readonly string[] {
  const joined = useStore((s) => (on ? minimizedIn(s.nodes, frameId).join("\n") : ""));
  return joined ? joined.split("\n") : NONE;
}

/**
 * On the Overview card of the Space the Overview was opened from: "2 minimized" and one mini chip per hidden
 * pane (mockups/canvas-minimize-chips.html, Option A). A mini chip goes back into the Space and restores its
 * pane. Nothing when no pane is minimized.
 */
export function SpaceMinimizedMark({ frameId, ids }: { frameId: string; ids: readonly string[] }) {
  const nodes = useStore((s) => s.nodeLookup);
  if (ids.length === 0) return null;
  return (
    <span className="canvas-frame-overview-min" data-testid="frame-overview-minimized">
      {`${ids.length} minimized`}
      {ids.map((id) => {
        const node = nodes.get(id) as Node | undefined;
        return node ? <MiniChip key={id} frameId={frameId} node={node} /> : null;
      })}
    </span>
  );
}

function MiniChip({ frameId, node }: { frameId: string; node: Node }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => paintChipFace(canvas.current, spaceChipFaces.get(node.id) ?? null, MINI_W, MINI_H), [node.id]);
  const label = paneLabel(node);
  return (
    <button
      type="button"
      className="canvas-frame-overview-min-chip nodrag"
      data-min-chip-frame={frameId}
      data-min-chip-node={node.id}
      aria-label={`Restore ${label}`}
      title={`Restore ${label}`}
      onClick={(e) => {
        e.stopPropagation();
        restoreFromOverview(frameId, node.id);
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <canvas ref={canvas} className="canvas-space-thumb-picture" aria-hidden="true" />
      <ChipBadge node={node} />
    </button>
  );
}
