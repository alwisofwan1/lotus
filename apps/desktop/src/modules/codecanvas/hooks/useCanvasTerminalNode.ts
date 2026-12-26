"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type React from "react";
import type { TerminalTheme } from "@/lib/design-system";
import { useLegacyTerminalRuntime } from "@/modules/codespace/hooks/useLegacyTerminalRuntime";
import { META_ENTER_SEQUENCE } from "@/modules/codespace/services/terminal-keybindings";
import { CANVAS_TERMINAL_TYPOGRAPHY } from "@/modules/codecanvas/services/canvas-terminal-typography";
import { buildSshCommand } from "@/modules/codespace/services/ssh-command";
import { remoteArgv } from "@/modules/codespace/services/ssh-argv";
import { tmuxSessionFor } from "@/modules/codecanvas/services/remote-host";
import { getActiveProjectLocation } from "@/modules/codecanvas/services/canvas-active-project";
import { machineKey } from "@/modules/codecanvas/services/machine";
import { getCanvasBehaviorSettings } from "./useCanvasBehaviorSettings";
import { isTerminalKeyTarget } from "@/modules/codecanvas/services/canvas-keyboard-guard";
import {
  clearTerminalKeyboardRequest,
  hasTerminalKeyboardRequest,
  isWritingInField,
} from "@/modules/codecanvas/services/terminal/terminal-keyboard-request";
import { useLinkStrip, type LinkStrip } from "@/modules/workspace-shell/components/SshLinkStrip";
import type { TerminalRuntimeStatus } from "@/modules/codespace/services/terminal-session-registry";
import {
  subscribeTerminalActivity,
  type TerminalActivity,
} from "@/modules/codespace/services/terminal-activity-registry";

export type CanvasSearchAPI = {
  findNext: (query: string) => boolean;
  findPrevious: (query: string) => boolean;
  clearSearch: () => void;
};

export interface UseCanvasTerminalNodeOptions {
  id: string;
  cwd: string;
  runtimeScope?: string;
  runtimePaneId?: string;
  onCwdChange?: (cwd: string) => void;
  terminalTheme?: TerminalTheme;
  allowTransparency?: boolean;
  /** Set to run on WebGL (canvas policy surface); told which renderer holds the grid. */
  onRendererChange?: (renderer: "webgl" | "dom") => void;
  /** When false the runtime pauses WebGL rendering and buffers output (zoomed-out glyph tier). */
  active?: boolean;
  /** When set, injects AGENT_CANVAS_* env vars into the PTY so agents can call canvas APIs. */
  canvasTerminalId?: string;
  /**
   * Set when this node adopted a cell the machine's Standalone Host already runs.
   *
   * The node then attaches to that cell's tmux session rather than starting anything of its own.
   */
  adoptedPaneId?: string;
  /**
   * A program to run in place of the shell, on this machine (a task delegated from the Dock, S4b).
   * Read when the PTY starts; a node on another machine never gets one (the spawner refuses).
   */
  launchCommand?: string[];
  /** The Lotus Claude account the PTY runs on (issues/07); local projects only. */
  claudeAccount?: string;
}

export interface UseCanvasTerminalNodeResult {
  containerRef: React.Ref<HTMLDivElement>;
  helperTextareaRef: React.Ref<HTMLTextAreaElement>;
  runtimeStatus: TerminalRuntimeStatus;
  activity: TerminalActivity;
  currentCwd: string;
  searchAPI: CanvasSearchAPI | null;
  // Search visibility — openSearch absorbs the "runtime must be ready" invariant.
  searchVisible: boolean;
  openSearch: () => void;
  closeSearch: () => void;
  /** Put the keyboard in this terminal. */
  focusTerminal: () => void;
  /** A remote node's link to its machine (plans/ssh-pane-durability, phase 3). */
  link: LinkStrip;
  sessionId: string | null;
}

/** How often a new terminal checks whether it can take the keyboard yet. */
const KEYBOARD_CLAIM_INTERVAL_MS = 50;

/** canvas:default scopes all canvas PTYs out of the CodeSpace fleet snapshot. */
const CANVAS_WORKSPACE_ID = "canvas:default";

/**
 * Wires a Canvas Terminal Node to the CodeSpace Terminal Pane Runtime and owns
 * its Canvas Terminal Action Bar state. Every canvas terminal always runs
 * active:true — all nodes are visually present and must render live. PTY
 * survives React unmount/remount; only closing the node kills the session.
 */
export function useCanvasTerminalNode({
  id,
  cwd,
  runtimeScope = CANVAS_WORKSPACE_ID,
  runtimePaneId = id,
  onCwdChange,
  terminalTheme,
  allowTransparency,
  onRendererChange,
  active = true,
  canvasTerminalId,
  adoptedPaneId,
  launchCommand,
  claudeAccount,
}: UseCanvasTerminalNodeOptions): UseCanvasTerminalNodeResult {
  const [runtimeStatus, setRuntimeStatus] = useState<TerminalRuntimeStatus>("idle");
  const [activity, setActivity] = useState<TerminalActivity>("idle");
  const [currentCwd, setCurrentCwd] = useState(cwd);
  const [sessionId, setSessionId] = useState<string | null>(null);
  // The folder the shell STARTS in, held for the life of the runtime pane. `cwd` follows every `cd`
  // (the node persists it), and the runtime rebuilds its xterm when its cwd changes, so passing the
  // live value on dropped the keyboard after each `cd`. A restart gets a new pane id, and with it
  // the last folder.
  const [spawn, setSpawn] = useState({ paneId: runtimePaneId, cwd });
  const spawnCwd = spawn.paneId === runtimePaneId ? spawn.cwd : cwd;
  if (spawn.paneId !== runtimePaneId) setSpawn({ paneId: runtimePaneId, cwd });
  // A dropped plain `ssh -t` node already gets the "Terminal exited" recovery, so no red strip.
  const link = useLinkStrip(sessionId, false);

  useEffect(() => subscribeTerminalActivity(runtimePaneId, setActivity), [runtimePaneId]);
  const [searchAPI, setSearchAPI] = useState<CanvasSearchAPI | null>(null);
  const [searchVisible, setSearchVisible] = useState(false);

  const handleCwdChange = useCallback(
    (newCwd: string) => {
      setCurrentCwd(newCwd);
      onCwdChange?.(newCwd);
    },
    [onCwdChange],
  );

  // A terminal on another machine is the same pane running `ssh -t` — the shape CodeSpace has used
  // since the Rust SSH PTY path was pruned (`useCodeSpaceWorkspaceManager.ts`). The pane's own cwd
  // goes empty because `cwd` names a directory over there, not here; the real one rides inside the
  // ssh command.
  const projectLocation = getActiveProjectLocation();
  const remoteKey = machineKey(projectLocation);
  const launchKey = launchCommand?.join("\u0000") ?? "";
  const terminalCommand = useMemo(
    () => {
      if (!projectLocation) return launchCommand?.length ? launchCommand : undefined;
      // An adopted cell is already running, in a tmux session the host started. Attaching is the
      // only honest thing a canvas node can do with it: opening a shell would leave the cell where
      // it was and draw an empty prompt next to it.
      if (adoptedPaneId) {
        return remoteArgv(projectLocation, ["tmux", "attach", "-t", tmuxSessionFor(adoptedPaneId)], spawnCwd);
      }
      return buildSshCommand({ target: projectLocation, remoteCwd: spawnCwd });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- remoteKey stands in for the machine
    [remoteKey, spawnCwd, adoptedPaneId, launchKey],
  );

  const { containerRef, helperTextareaRef, focus: focusTerminal } = useLegacyTerminalRuntime({
    active,
    workspaceId: runtimeScope,
    paneId: runtimePaneId,
    cwd: projectLocation ? "" : spawnCwd,
    terminalCommand,
    // An account id names a folder on this desktop; a remote project's PTY is ssh.
    claudeAccount: projectLocation ? undefined : claudeAccount,
    fontSize: CANVAS_TERMINAL_TYPOGRAPHY.fontSize,
    history: [],
    onRuntimeStatusChange: setRuntimeStatus,
    onRuntimeSessionIdChange: setSessionId,
    onCurrentDirectoryChange: handleCwdChange,
    terminalTheme,
    allowTransparency,
    renderAccelerationEligible: Boolean(onRendererChange),
    canvasWebgl: onRendererChange ? { onRendererChange } : undefined,
    onSearchReady: setSearchAPI,
    canvasTerminalId,
    // Shift+Enter → Meta+Enter (newline in zsh/Claude Code, no-op in bash) while the canvas
    // setting is on. Read live from the store so the Settings toggle applies without a remount.
    shiftEnterNewline: () =>
      getCanvasBehaviorSettings().terminalShiftEnterNewline ? META_ENTER_SEQUENCE : null,
  });

  const openSearch = useCallback(() => {
    if (searchAPI) setSearchVisible(true);
  }, [searchAPI]);
  const closeSearch = useCallback(() => {
    setSearchVisible(false);
    focusTerminal();
  }, [focusTerminal]);

  // Opened or restarted by the user: take the keyboard as soon as the xterm exists.
  useEffect(() => {
    if (!hasTerminalKeyboardRequest(id)) return;
    // Working in another terminal since then: the user has moved on, leave the keyboard there.
    const onUse = (event: Event) => {
      if (isTerminalKeyTarget(event.target)) clearTerminalKeyboardRequest(id);
    };
    window.addEventListener("keydown", onUse, true);
    window.addEventListener("pointerdown", onUse, true);
    const timer = setInterval(() => {
      if (!hasTerminalKeyboardRequest(id)) {
        clearInterval(timer);
        return;
      }
      const input = helperTextareaRef.current;
      if (!input || isWritingInField()) return;
      focusTerminal();
      if (document.activeElement !== input) return;
      clearTerminalKeyboardRequest(id);
      clearInterval(timer);
    }, KEYBOARD_CLAIM_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", onUse, true);
      window.removeEventListener("pointerdown", onUse, true);
    };
  }, [focusTerminal, helperTextareaRef, id, runtimePaneId]);

  return {
    containerRef: containerRef as React.Ref<HTMLDivElement>,
    helperTextareaRef: helperTextareaRef as React.Ref<HTMLTextAreaElement>,
    runtimeStatus,
    activity,
    currentCwd,
    searchAPI,
    searchVisible,
    link: link.state,
    sessionId,
    openSearch,
    closeSearch,
    focusTerminal,
  };
}
