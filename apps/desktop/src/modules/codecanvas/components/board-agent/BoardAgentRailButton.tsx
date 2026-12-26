"use client";
import { Sparkle } from "lucide-react";
import { boardAgentPanelStore, useBoardAgentPanel } from "../../services/board-agent/board-agent-store";

/** The tool rail's last button on a Board: opens the agent's panel. The dot says it is drawing, or that a drawing waits. */
export function BoardAgentRailButton() {
  const { boardId, open, attention } = useBoardAgentPanel();
  if (!boardId) return null;
  return (
    <>
      <hr className="canvas-tool-rail-rule" />
      <button
        type="button"
        className="canvas-tool-rail-btn board-agent-rail-btn"
        aria-label="Ask an agent"
        aria-pressed={open}
        title="Ask an agent — I"
        data-attention={(attention && !open) || undefined}
        onClick={boardAgentPanelStore.toggle}
      >
        <Sparkle size={16} />
      </button>
    </>
  );
}
