"use client";
import { NodeToolbar, Position } from "@xyflow/react";
import { SquareDashed } from "lucide-react";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";

interface Props {
  /** The selected nodes the toolbar floats above (Frames excluded by the caller). */
  nodeIds: string[];
  onCreateFrame: () => void;
  /** Only drawn shapes are selected: ⌘G groups those (useShapeGroups), so the Space button does not claim it. */
  onlyShapes?: boolean;
}

/**
 * "N selected | ▢ Space ⌘G" above a multi-selection (decision 25, mockup 5a). NodeToolbar anchors
 * to the selection's bounds and follows pan/zoom, so no viewport maths lives here. Rendered as a
 * child of the ReactFlow tree. It is a toolbar, not a menu: it never covers anything the user is
 * working in, so it takes no occlusion lock.
 *
 * occlusion-exempt: a small toolbar anchored to the selection (NodeToolbar), not a modal or a layer
 * over the canvas; it may sit above a Canvas Browser Node it belongs to.
 */
export function CanvasFrameSelectionToolbar({ nodeIds, onCreateFrame, onlyShapes = false }: Props) {
  const shortcut = useFormatShortcut();
  if (nodeIds.length < 2) return null;
  return (
    <NodeToolbar nodeId={nodeIds} isVisible position={Position.Top} offset={14} className="nodrag nopan">
      <div className="canvas-frame-selbar" role="toolbar" aria-label="Selection" data-testid="frame-selection-toolbar">
        <span className="canvas-frame-selbar-count">{`${nodeIds.length} selected`}</span>
        <button type="button" className="canvas-frame-selbar-btn" onClick={onCreateFrame} title={`Group the selection into a Space${onlyShapes ? "" : ` (${shortcut("⌘G")})`}`}>
          <SquareDashed size={14} aria-hidden="true" />
          Space
          {onlyShapes ? null : <kbd>{shortcut("⌘G")}</kbd>}
        </button>
      </div>
    </NodeToolbar>
  );
}
