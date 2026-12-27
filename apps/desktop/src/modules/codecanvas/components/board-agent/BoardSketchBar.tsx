"use client";
import { NodeToolbar, Position } from "@xyflow/react";

/**
 * Under a selected sketch: turn it into a real page, or say what to change.
 *
 * occlusion-exempt: a small bar under shapes on a Board, and a Board never holds a browser to cover.
 */
export function BoardSketchBar({ ids, onMakeReal, onChange }: { ids: string[]; onMakeReal: () => void; onChange: () => void }) {
  return (
    <NodeToolbar nodeId={ids} isVisible position={Position.Bottom} offset={16} className="nodrag nopan">
      <div className="board-bar" role="toolbar" aria-label="Sketch">
        <button type="button" data-main onClick={onMakeReal}>Make it real</button>
        <button type="button" onClick={onChange}>Change it</button>
      </div>
    </NodeToolbar>
  );
}
