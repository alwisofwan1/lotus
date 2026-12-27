"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Panel } from "@xyflow/react";
import { Brain } from "lucide-react";
import { codecanvasMemoryArchiveExpired } from "@/lib/tauri/codecanvas";
import { isTauri } from "@/lib/tauri/runtime";
import { useCanvasZoomActions } from "./CanvasZoomControl";
import { CanvasCornerControlBar } from "./CanvasCornerControlBar";
import { CanvasProjectMemoryPanel } from "./memory/CanvasProjectMemoryPanel";
import { PROJECT_PANEL_DISMISS_ATTR } from "./CanvasProjectPanel";
import { useCodeCanvasProjectMemory } from "../hooks/useCodeCanvasProjectMemory";
import type { CanvasViewportZoomBounds } from "../services/canvas-viewport-store";

interface Props {
  bounds: CanvasViewportZoomBounds;
  nodeCount: number;
  projectId: string | null | undefined;
  /**
   * Where Memory draws: its row goes into the project menu's `menu` slot (null while that menu is
   * closed) and its popover into the Top Bar's `pop` slot. The corner itself keeps only zoom.
   * Elements, not refs: a portal must re-render when its target mounts.
   */
  slots: { pop: HTMLElement | null; menu: HTMLElement | null };
}

/**
 * Zoom in the bottom-right corner, plus the project's Memory, which lives in the project menu (Top
 * Bar) and opens as a popover under it.
 */
export function CanvasCornerControls({ bounds, nodeCount, projectId, slots }: Props) {
  const { zoom, handleFitAll, handleZoomIn, handleZoomOut } = useCanvasZoomActions(bounds, nodeCount);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const hasProject = typeof projectId === "string" && projectId.length > 0;
  const memory = useCodeCanvasProjectMemory(hasProject ? projectId : null);
  const { refresh } = memory;

  // Opportunistic retention hygiene, once per project open (moved here from the old memory dock).
  useEffect(() => {
    if (!hasProject || !isTauri()) return;
    let cancelled = false;
    void codecanvasMemoryArchiveExpired(projectId as string)
      .then((archived) => { if (!cancelled && archived > 0) void refresh(); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [hasProject, projectId, refresh]);

  const open = memoryOpen && hasProject;
  const toggleMemory = () => setMemoryOpen((value) => !value);
  const popover = open ? (
        <div className="canvas-corner-memory-pop">
          <CanvasProjectMemoryPanel
            open
            items={memory.items}
            loading={memory.loading}
            error={memory.error}
            includeArchived={memory.includeArchived}
            onSearch={(query) => void memory.search(query)}
            onWrite={(input) => void memory.write(input)}
            onArchive={(itemId) => void memory.archive(itemId)}
            onRestore={(itemId) => void memory.restore(itemId)}
            onSetPinned={(itemId, pinned) => void memory.setPinned(itemId, pinned)}
            onIncludeArchivedChange={(next) => void memory.setIncludeArchived(next)}
            onRefresh={() => void memory.refresh()}
            onClose={() => setMemoryOpen(false)}
          />
        </div>
  ) : null;

  // occlusion-exempt: the row lands inside the project menu (which holds the lock) and the popover
  // under the Top Bar, never over a node's native WebView by themselves.
  const hosted = (
    <>
      {slots.pop && popover ? createPortal(<div className="canvas-topbar-pop">{popover}</div>, slots.pop) : null}
      {slots.menu && hasProject
        ? createPortal(
              <button type="button" aria-expanded={open} className="canvas-project-tool" title="Memory" {...{ [PROJECT_PANEL_DISMISS_ATTR]: "" }} onClick={toggleMemory}>
                <Brain size={15} strokeWidth={1.9} aria-hidden />
                <span>Memory</span>
                {memory.items.length > 0 ? <span className="canvas-project-tool-count">{memory.items.length}</span> : null}
              </button>,
            slots.menu,
          )
        : null}
    </>
  );

  return (
    <Panel position="bottom-right" className="canvas-corner-panel">
      {hosted}
      <CanvasCornerControlBar zoom={zoom} bounds={bounds} onFitAll={handleFitAll} onZoomIn={handleZoomIn} onZoomOut={handleZoomOut} />
    </Panel>
  );
}
