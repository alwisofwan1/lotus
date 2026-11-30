import type { Workspace } from "@/modules/codespace/components/types";
import {
  createTerminalSession,
  detachTerminalSession,
  hasTerminalSession,
} from "@/modules/codespace/services/terminal-session-registry";

/** The size an offscreen pane starts at; the view resizes it, and the TUI redraws, when it mounts. */
export const OFFSCREEN_GEOMETRY = { cols: 120, rows: 36 } as const;

export type OffscreenStartPorts = {
  has: typeof hasTerminalSession;
  create: typeof createTerminalSession;
  detach: typeof detachTerminalSession;
};

const registry: OffscreenStartPorts = {
  has: hasTerminalSession,
  create: createTerminalSession,
  detach: detachTerminalSession,
};

/**
 * Starts a pane's PTY with no view, for a pane born where nothing draws it (another workspace, a
 * Frame off screen); only a direct-launch pane, since a shell-fronted one needs its command typed.
 * The view reattaches to this session when it mounts (`TerminalV2SessionStarter.start`).
 */
export function startOffscreenPane(workspace: Workspace, paneId: string, ports: OffscreenStartPorts = registry): boolean {
  const cell = workspace.cells.find((candidate) => candidate.id === paneId);
  if (!cell || cell.type !== "terminal" || !cell.terminalCommand?.length) return false;
  if (ports.has(paneId)) return false;
  const handle = ports.create({
    paneId,
    workspaceId: workspace.id,
    cwd: cell.cwd,
    ...OFFSCREEN_GEOMETRY,
    onOutput: () => undefined,
    command: cell.terminalCommand,
    claudeAccount: cell.claudeAccount,
    location: workspace.location ?? null,
  });
  ports.detach(paneId);
  // A failed start already marks the pane "failed" in the registry.
  void handle.connectPromise.catch(() => undefined);
  return true;
}
