import type { Workspace } from "@/modules/codespace/components/types";
import {
  createTerminalSession,
  detachTerminalSession,
  hasTerminalSession,
  writeTerminalSession,
} from "@/modules/codespace/services/terminal-session-registry";
import { normalizeTerminalV2NativeInitialCommand } from "@/modules/codespace/terminal-v2/runtime/terminal-v2-native-initial-command";

/** The size an offscreen pane starts at; the view resizes it, and the TUI redraws, when it mounts. */
export const OFFSCREEN_GEOMETRY = { cols: 120, rows: 36 } as const;

export type OffscreenStartPorts = {
  has: typeof hasTerminalSession;
  create: typeof createTerminalSession;
  detach: typeof detachTerminalSession;
  write: typeof writeTerminalSession;
};

const registry: OffscreenStartPorts = {
  has: hasTerminalSession,
  create: createTerminalSession,
  detach: detachTerminalSession,
  write: writeTerminalSession,
};

/**
 * Starts a pane's PTY with no view, for a pane born where nothing draws it (another workspace, a
 * Frame off screen, Code behind the Chat view). The view reattaches to this session when it mounts
 * (`TerminalV2SessionStarter.start`).
 *
 * A shell-fronted pane (codex, a claude without its own command) starts its shell, and its agent
 * command is typed here once the shell is up: the view types only into a session it CREATED, so on
 * reattach it types nothing, and the command is never sent twice (#359).
 */
export function startOffscreenPane(workspace: Workspace, paneId: string, ports: OffscreenStartPorts = registry): boolean {
  const cell = workspace.cells.find((candidate) => candidate.id === paneId);
  if (!cell || cell.type !== "terminal") return false;
  const command = cell.terminalCommand?.length ? cell.terminalCommand : undefined;
  const typed = command ? null : normalizeTerminalV2NativeInitialCommand(cell.agentCommand);
  if (!command && !typed) return false;
  if (ports.has(paneId)) return false;
  const handle = ports.create({
    paneId,
    workspaceId: workspace.id,
    cwd: cell.cwd,
    ...OFFSCREEN_GEOMETRY,
    onOutput: () => undefined,
    command,
    claudeAccount: cell.claudeAccount,
    location: workspace.location ?? null,
  });
  ports.detach(paneId);
  // A failed start already marks the pane "failed" in the registry.
  void handle.connectPromise.then(
    () => {
      if (typed) ports.write(paneId, typed, { origin: "system", intent: "initial-command", submitted: false });
    },
    () => undefined,
  );
  return true;
}
