"use client";
import type { ReactNode } from "react";
import { NodeToolbar, Position } from "@xyflow/react";

/**
 * Under a selected sketch or page: its next step, or say what to change.
 *
 * occlusion-exempt: a small bar under shapes on a Board, and a Board never holds a browser to cover.
 */
export function BoardSketchBar({ ids, name, next, onNext, onChange }: { ids: string[]; name: string; next: ReactNode; onNext: () => void; onChange: () => void }) {
  return (
    <NodeToolbar nodeId={ids} isVisible position={Position.Bottom} offset={16} className="nodrag nopan">
      <div className="board-bar" role="toolbar" aria-label={name}>
        <button type="button" data-main onClick={onNext}>{next}</button>
        <button type="button" onClick={onChange}>Change it</button>
      </div>
    </NodeToolbar>
  );
}
