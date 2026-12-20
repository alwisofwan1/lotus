"use client";
import { memo } from "react";
import { Maximize2, Minimize2, Minus } from "lucide-react";
import { useNodeId } from "@xyflow/react";
import { useSpaceMaximizeRole } from "../../services/canvas-space-maximize-store";
import { canvasSpaceMinimizeStore, useSpaceMinimizable } from "../../services/canvas-space-minimize-store";

interface CanvasNodeFocusActionProps {
  /** Toggle focus mode (hero + right rail) on this node. */
  onFocus: () => void;
  /**
   * Local chrome class so the action blends with each node's header idiom (terminal `cth-action`,
   * browser `cbk-btn`, note/task `canvas-node-close`, …). The Scan glyph is the constant signifier
   * that keeps the affordance reading identically across every node type.
   */
  className?: string;
  iconSize?: number;
}

/**
 * The shared "focus this node" chrome action. One icon (Scan) + one behaviour (toggle focus mode,
 * stopping propagation so the click never drags the node or reaches the canvas) for every node
 * type — agent, terminal, browser, music, note, task, plan, context, critic, gate, team, skills.
 * Placed just before each header's close button.
 *
 * Inside Space Focus the same action maximizes the pane (node focus uses the maximize layout there, see
 * canvas-space-maximize.ts), so on members of the Space in Focus it reads Maximize / Restore instead, and a
 * Minimize button joins it (to a Top Bar thumbnail, canvas-space-minimize.ts) while no pane is maximized.
 */
export const CanvasNodeFocusAction = memo(function CanvasNodeFocusAction({
  onFocus,
  className = "canvas-persona-action canvas-persona-action--focus",
  iconSize = 11,
}: CanvasNodeFocusActionProps) {
  const nodeId = useNodeId();
  const role = useSpaceMaximizeRole(nodeId);
  const minimizable = useSpaceMinimizable(nodeId) && role === "maximize";
  // One ⛶ on every pane (mockups/canvas-one-mode.html): it fills the window, in a Space (maximize) or on the board (focus).
  const Icon = role === "restore" ? Minimize2 : Maximize2;
  const label = role === "restore" ? "Restore" : "Maximize";
  const title =
    role === "maximize"
      ? "Maximize (double-click header also works · Esc to restore)"
      : role === "restore"
        ? "Restore the split (Esc)"
        : "Maximize (double-click header also works · Esc to exit)";
  const focusButton = (
    <button
      type="button"
      className={`${className} pane-ctl pane-ctl--max`}
      aria-label={label}
      aria-pressed={role === "none" ? undefined : role === "restore"}
      data-space-maximize={role === "none" ? undefined : role}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onFocus();
      }}
    >
      <Icon size={iconSize} aria-hidden />
    </button>
  );
  if (!minimizable || !nodeId) return focusButton;
  return (
    <>
      <button
        type="button"
        className={`${className} canvas-space-minimize-action pane-ctl`}
        aria-label="Minimize"
        title="Minimize to the Top Bar"
        onClick={(e) => {
          e.stopPropagation();
          canvasSpaceMinimizeStore.request(nodeId);
        }}
      >
        <Minus size={iconSize} aria-hidden />
      </button>
      {focusButton}
    </>
  );
});
