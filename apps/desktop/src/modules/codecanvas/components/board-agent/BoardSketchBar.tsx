"use client";
import type { ReactNode } from "react";
import { NodeToolbar, Position } from "@xyflow/react";
import { Share } from "lucide-react";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";

/**
 * Under a selected sketch or page: its next step, or say what to change.
 *
 * occlusion-exempt: a small bar under shapes on a Board, and a Board never holds a browser to cover.
 */
export function BoardSketchBar({ ids, name, next, onNext, onChange, onGroup, onExport }: { ids: string[]; name: string; /** Null: only what works for any selection. */ next: ReactNode; onNext?: () => void; onChange?: () => void; onGroup?: (() => void) | null; onExport: () => void }) {
  const shortcut = useFormatShortcut();
  return (
    <NodeToolbar nodeId={ids} isVisible position={Position.Bottom} offset={16} className="nodrag nopan">
      <div className="board-bar" role="toolbar" aria-label={name}>
        {next ? <>
          <button type="button" data-main onClick={onNext}>{next}</button>
          <button type="button" onClick={onChange}>Change it</button>
        </> : onGroup ? <button type="button" data-main onClick={onGroup}>Group</button> : null}
        <button type="button" data-icon={next ? "" : undefined} data-main={next || onGroup ? undefined : ""} aria-label="Export" title={`Export (${shortcut("⇧⌘E")})`} onClick={onExport}><Share size={15} aria-hidden="true" />{next ? null : "Export"}</button>
      </div>
    </NodeToolbar>
  );
}
