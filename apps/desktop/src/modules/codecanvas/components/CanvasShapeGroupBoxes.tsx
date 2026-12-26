"use client";
import { ViewportPortal, useStore } from "@xyflow/react";
import { useGroupResize, type GroupResizeDeps } from "../hooks/useGroupResize";
import { boundsOf, nodeRect } from "../services/board-agent/board-shapes";
import { groupsOf, type selectedGroups } from "../services/canvas-shape-groups";
import { useEnteredShapeGroup } from "../services/canvas-shape-group-store";
import type { Corner } from "../services/canvas-shape-scale";

const PAD = 6;
const CORNERS: readonly Corner[] = ["nw", "ne", "sw", "se"];

interface Props extends GroupResizeDeps {
  boxes: ReturnType<typeof selectedGroups>;
}

/**
 * One box around each selected group of shapes, with a knob on each corner to resize it, and a dashed box around
 * the group the user is in.
 */
export function CanvasShapeGroupBoxes({ boxes, ...deps }: Props) {
  const entered = useEnteredShapeGroup();
  const zoom = useStore((s) => s.transform[2]);
  const startResize = useGroupResize(deps);
  const around = entered ? boundsOf(deps.nodes.filter((n) => groupsOf(n).includes(entered)).map(nodeRect)) : null;
  if (boxes.length === 0 && !around) return null;
  const place = (box: { x: number; y: number; w: number; h: number }) => ({ left: box.x - PAD, top: box.y - PAD, width: box.w + PAD * 2, height: box.h + PAD * 2 });
  return (
    <ViewportPortal>
      {around ? <div className="canvas-group-box canvas-group-box--drilled" style={place(around)} /> : null}
      {boxes.map(({ id, box, members }) => (
        <div key={id} className="canvas-group-box" style={place(box)}>
          {CORNERS.map((corner) => (
            <div
              key={corner}
              className="canvas-group-knob nodrag nopan"
              data-corner={corner}
              style={{ scale: 1 / zoom }} // the same size on screen at every zoom
              onPointerDown={(e) => startResize(e, corner, box, members)}
            />
          ))}
        </div>
      ))}
    </ViewportPortal>
  );
}
