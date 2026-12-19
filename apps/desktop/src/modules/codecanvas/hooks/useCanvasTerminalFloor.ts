"use client";
import { useMemo } from "react";
import type { CanvasTheme } from "../types/canvas-theme";
import { resolveSpaceSheetFloor } from "../services/theme/terminal-floor";
import { useCanvasTheme } from "./useCanvasTheme";

/** xterm's background while the pane's glass shows through it. */
export const GLASS_TERMINAL_BACKGROUND = "rgba(0, 0, 0, 0)";

/** Set `localStorage["lotus.canvas.terminalGlass"] = "off"` to keep every terminal solid (A/B measuring). */
function terminalGlassAllowed(): boolean {
  try {
    return typeof window === "undefined" || window.localStorage.getItem("lotus.canvas.terminalGlass") !== "off";
  } catch {
    return true;
  }
}

/**
 * The active theme and the floor a canvas terminal paints on: what the pane's chrome glass averages to
 * (resolveSpaceSheetFloor). One look for every pane, in a Space or on the board.
 *
 * `glass`: a terminal on the WebGL renderer goes transparent so the glass shows through. Only WebGL: the
 * GPU blends the cells. On the DOM renderer a transparent xterm cost ~30% of the webview main thread
 * (plans/canvas-terminal-opaque-floor), so a DOM terminal, or one that lost its GPU context, stays solid.
 */
export function useCanvasTerminalFloor(renderer: "webgl" | "dom" = "dom"): {
  theme: CanvasTheme;
  floor: string;
  glass: boolean;
  background: string;
} {
  const { theme } = useCanvasTheme();
  const floor = useMemo(() => resolveSpaceSheetFloor(theme).background, [theme]);
  const glass = renderer === "webgl" && terminalGlassAllowed();
  return { theme, floor, glass, background: glass ? GLASS_TERMINAL_BACKGROUND : floor };
}
