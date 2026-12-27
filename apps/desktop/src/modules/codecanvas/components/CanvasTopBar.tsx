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
  onSelectProject?: CanvasAppNav["onSelectProject"];
  onNewProject?: () => void;
  /** Closes the given project, or the active one without an id. */
  onCloseProject?: (projectId?: string) => void;
  onRenameProject?: CanvasAppNav["onRenameProject"];
  onCopyProjectPath?: CanvasAppNav["onCopyProjectPath"];
  /** $HOME, to shorten the active project's path. */
  home?: string | null;
  /** The Space Switcher, in the centre of the bar. */
  frameSwitcher?: ComponentProps<typeof CanvasControlCluster>["frameSwitcher"];
  /** The Dock button, on the right. */
  dock?: Pick<CanvasAppNav, "onToggleDock" | "dockOpen" | "dockWaiting" | "dockChord">;
  onToggleFrameOverview?: () => void;
  frameOverviewOpen?: boolean;
  /** Where Memory draws (CanvasCornerControls portals into these). */
  slots?: ComponentProps<typeof CanvasControlCluster>["slots"];
}

/**
 * The Top Bar: the one place the canvas's navigation lives — project on the left, Spaces in the
 * centre, Dock on the right — each in its own small glass pill. The strip itself is the window's
 * title bar: drag it to move the window, double-click it to zoom. Tauri only honours
 * `data-tauri-drag-region` on the element the pointer actually hits, so the strip takes the
 * pointer and everything between it and the pills is pointer-transparent (layout.css).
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
  onRenameProject,
  onCopyProjectPath,
  home,
  frameSwitcher,
  dock,
  onToggleFrameOverview,
  frameOverviewOpen,
  slots,
}: Props) {
  return (
    <div className="canvas-topbar" role="banner" data-tauri-drag-region>
      <nav className="canvas-topbar-row" aria-label="Canvas">
        <CanvasControlCluster
          projectRestoring={projectRestoring}
          frameSwitcher={frameSwitcher}
          slots={slots}
          nav={{
            projects,
            activeProjectId,
            fallbackName: projectName,
            home,
            onSelectProject: onSelectProject ?? (() => {}),
            onOpenCanvases: onOpenCanvases ?? (() => {}),
            onOpenSettings,
            onNewProject: onNewProject ?? (() => {}),
            onCloseProject: onCloseProject ?? (() => {}),
            onRenameProject,
            onCopyProjectPath,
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
