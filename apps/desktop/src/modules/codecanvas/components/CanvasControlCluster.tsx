"use client";
import type { ComponentProps, ReactNode } from "react";
import { PanelRight } from "lucide-react";
import { describeDockWaiting, type CanvasDockWaiting } from "../hooks/useCanvasDock";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { CanvasFrameSwitcher } from "./CanvasFrameSwitcher";
import { CanvasProjectMenu } from "./CanvasProjectMenu";
import { CanvasUpdateButton } from "./CanvasUpdateButton";
import type { RemoteHostCell } from "../services/remote-host";
import type { SheetTrackerTask } from "../services/commands/command-sheet-items";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { useOverviewFromSpace } from "../services/canvas-frame-overview-store";
import { attachSpaceFocusSlot } from "../services/canvas-space-focus-slot";

/** The app-effect channel: open projects + the navigation callbacks the chrome and NL intents share. */
export interface CanvasAppNav {
  projects: CodeCanvasProjectMeta[];
  activeProjectId: string | null;
  onSelectProject: (projectId: string, nodeId?: string) => void;
  onOpenCanvases: () => void;
  onOpenSettings: () => void;
  /** Silence every voice the canvas speaks with (Cmd-K 'Stop All Speech', Lotus #176). */
  onStopAllSpeech?: () => void;
  onNewProject: () => void;
  /** Close a project by id; omit to close the currently-active one (the menu's arg-less usage). */
  onCloseProject: (projectId?: string) => void;
  onRenameProject?: (projectId: string, alias: string | null) => void;
  onCopyProjectPath?: (projectId: string) => void;
  /**
   * Take over a cell the project's machine already runs under its own Standalone Host.
   *
   * Optional, and absent on every machine that runs no host — which is why the ⌘K rows for it
   * simply do not exist there rather than appearing greyed out.
   */
  onAdoptHostCell?: (cell: RemoteHostCell) => void;
  /** Place an issue's Factory Run on the canvas, from ⌘K (#146). */
  onAddFactoryRun?: (run: { repo: string; issue: number | string; title: string }) => void;
  /**
   * The one Dock button (`plans/canvas-dock/`). Every Dock app is a tab inside the Dock, so adding a
   * feature never adds a button here.
   */
  onToggleDock?: () => void;
  /** Open the Dock on Automation (⌘K "Open Automations"). */
  onOpenAutomation?: () => void;
  /** Open the Dock on Fleet (⌘K "Fleet"). */
  onOpenFleet?: () => void;
  /** ⌘K "From Tasks…": open tasks on the tracker board, and placing one here (board 18). */
  trackerTasks?: SheetTrackerTask[];
  onPlaceTask?: (task: SheetTrackerTask) => void;
  /** ⌘K "Open file…": place a File Node (plans/canvas-code, S3). */
  onOpenFile?: (path: string) => void;
  loadProjectFiles?: () => Promise<string[]>;
  rootDir?: string;
  dockOpen?: boolean;
  /** Each app with something waiting; the badge shows their sum. */
  dockWaiting?: readonly CanvasDockWaiting[];
  /** The Dock chord as bound, e.g. "⌘B", for the tooltip. */
  dockChord?: string;
  /** Enter or leave the Space Overview (LOT2-125); its button sits at the end of the Space Switcher. */
  onToggleFrameOverview?: () => void;
  /** Whether the Overview is open, so its button reads as pressed. */
  frameOverviewOpen?: boolean;
}

interface Props {
  nav: CanvasAppNav & { fallbackName?: string | null; home?: string | null };
  frameSwitcher?: Omit<ComponentProps<typeof CanvasFrameSwitcher>, "overview">;
  /** Beside the project name: the DEV dot and the remote machine chip. */
  projectAdornment?: ReactNode;
  /** Shown instead of the project label while projects are still being restored. */
  projectRestoring?: boolean;
  /** Where Memory draws: its row in the project menu, its popover under the project pill. */
  slots?: { pop: (el: HTMLElement | null) => void; menu: (el: HTMLElement | null) => void };
}

/**
 * The Top Bar's three zones (mockups/canvas-frames-dock-redesign.html): where you are on the left
 * (project menu, which also holds Memory, Settings and Home), the Spaces in the centre with
 * the Overview at their end, and the Dock on the right. Nothing else is drawn on the top edge, except
 * the Space Focus slot left of the Dock while a Space is in Focus (canvas-space-focus-slot.ts).
 *
 * Every tile is `--cc-control` square with a 16px icon; sizing lives in `styles/canvas/layout.css`.
 */
export function CanvasControlCluster({ nav, frameSwitcher, projectAdornment, projectRestoring, slots }: Props) {
  // Space Focus controls (thumbnails, Add, …) portal into a slot that exists only while focused, and
  // in an Overview opened from a Space, where Add stays in place, dimmed (the Top Bar does not jump).
  const focusedId = useSpaceFocusFrameId();
  const overviewFrom = useOverviewFromSpace();
  const focused = focusedId !== null || overviewFrom !== null;
  return (
    <div className="canvas-cc">
      <div className="canvas-cc-zone canvas-cc-start canvas-topnav" data-tauri-drag-region>
        <CanvasProjectMenu
          projects={nav.projects}
          activeProjectId={nav.activeProjectId}
          fallbackName={nav.fallbackName}
          home={nav.home}
          restoring={projectRestoring}
          onSelectProject={nav.onSelectProject}
          onOpenCanvases={nav.onOpenCanvases}
          onNewProject={nav.onNewProject}
          onCloseProject={nav.onCloseProject}
          onRenameProject={nav.onRenameProject}
          onCopyProjectPath={nav.onCopyProjectPath}
          onOpenSettings={nav.onOpenSettings}
          extraRowsSlot={slots?.menu}
          showHome
        />
        {projectAdornment}
        {slots ? <span ref={slots.pop} className="canvas-topbar-pop-anchor" /> : null}
      </div>
      {frameSwitcher ? (
        <div className="canvas-cc-zone canvas-cc-center canvas-topnav" data-tauri-drag-region>
          <CanvasFrameSwitcher
            {...frameSwitcher}
            overview={nav.onToggleFrameOverview ? { open: !!nav.frameOverviewOpen, onToggle: nav.onToggleFrameOverview } : undefined}
          />
        </div>
      ) : null}
      <div className="canvas-cc-zone canvas-cc-end" data-tauri-drag-region>
        <CanvasUpdateButton compact={focused} />
        {focused ? <div ref={attachSpaceFocusSlot} className="canvas-cc-focus-slot" data-testid="space-focus-slot" /> : null}
        {nav.onToggleDock ? (
          <div className="canvas-topnav canvas-cc-dock-group">
            <DockButton nav={nav} />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Quiet at rest: the same tile as every other control, a count only when something waits.
 * The tooltip names what waits, so the sum never hides which app it came from.
 */
function DockButton({ nav }: { nav: CanvasAppNav }) {
  const waiting = nav.dockWaiting ?? [];
  const total = waiting.reduce((sum, item) => sum + item.count, 0);
  const chord = nav.dockChord ? ` · ${nav.dockChord}` : "";
  const what = total > 0 ? ` · ${describeDockWaiting(waiting)}` : "";
  return (
    <button
      type="button"
      className="canvas-nl-icon canvas-cc-btn canvas-cc-dock"
      aria-label={`${nav.dockOpen ? "Hide" : "Show"} the Dock${total > 0 ? `, ${total} waiting` : ""}`}
      title={`Dock${nav.dockOpen ? " · on" : ""}${what}${chord}`}
      aria-pressed={!!nav.dockOpen}
      data-active={nav.dockOpen ? "true" : undefined}
      onClick={nav.onToggleDock}
    >
      <PanelRight size={15} strokeWidth={1.75} />
      {total > 0 ? <span className="canvas-dock-badge" aria-hidden>{total > 99 ? "99+" : total}</span> : null}
    </button>
  );
}
