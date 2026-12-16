"use client";
import type { ComponentProps } from "react";
import { isDevBuild } from "@/lib/build-env";
import { CanvasControlCluster, type CanvasAppNav } from "./CanvasControlCluster";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { CanvasMachineStatus, type CanvasMachineStatusProps } from "./CanvasMachineStatus";

interface Props {
  projectName: string;
  /** Absent for a project on this machine — a local node stays unlabelled. */
  machine?: CanvasMachineStatusProps | null;
  onOpenSettings: () => void;
  onOpenCanvases?: () => void;
  /** Project switcher data + actions (canvas top-bar dropdown). */
  projects?: CodeCanvasProjectMeta[];
  activeProjectId?: string | null;
  projectRestoring?: boolean;
  onSelectProject?: (projectId: string) => void;
  onNewProject?: () => void;
  onCloseProject?: () => void;
  /** The Space Switcher, in the centre of the bar. */
  frameSwitcher?: ComponentProps<typeof CanvasControlCluster>["frameSwitcher"];
  /** The Dock button, on the right. */
  dock?: Pick<CanvasAppNav, "onToggleDock" | "dockOpen" | "dockWaiting" | "dockChord">;
  onToggleFrameOverview?: () => void;
  frameOverviewOpen?: boolean;
  /** Where Memory / Sessions draw (CanvasCornerControls portals into these). */
  slots?: ComponentProps<typeof CanvasControlCluster>["slots"];
}

/**
 * The Top Bar: the one place the canvas's navigation lives — project on the left, Spaces in the
 * centre, Dock on the right — each in its own small glass pill. The strip between them stays
 * click-through and keeps `data-tauri-drag-region`, so the window stays draggable.
 */
export function CanvasTopBar({
  projectName,
  machine = null,
  onOpenSettings,
  onOpenCanvases,
  projects = [],
  activeProjectId = null,
  projectRestoring = false,
  onSelectProject,
  onNewProject,
  onCloseProject,
  frameSwitcher,
  dock,
  onToggleFrameOverview,
  frameOverviewOpen,
  slots,
}: Props) {
  return (
    <div className="canvas-topbar" role="banner">
      <nav className="canvas-topbar-row" data-tauri-drag-region aria-label="Canvas">
        <CanvasControlCluster
          projectRestoring={projectRestoring}
          frameSwitcher={frameSwitcher}
          slots={slots}
          nav={{
            projects,
            activeProjectId,
            fallbackName: projectName,
            onSelectProject: onSelectProject ?? (() => {}),
            onOpenCanvases: onOpenCanvases ?? (() => {}),
            onOpenSettings,
            onNewProject: onNewProject ?? (() => {}),
            onCloseProject: onCloseProject ?? (() => {}),
            ...dock,
            onToggleFrameOverview,
            frameOverviewOpen,
          }}
          projectAdornment={
            <>
              {isDevBuild() && <span className="canvas-topbar-dev" role="img" aria-label="Development build" title="Development build (tauri dev)" />}
              {machine ? <CanvasMachineStatus {...machine} placement="down" /> : null}
            </>
          }
        />
      </nav>
    </div>
  );
}
