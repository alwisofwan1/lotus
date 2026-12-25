import { tauriInvoke } from "./runtime";

/** Gives the keyboard back to the Lotus window: a page that steps aside for a panel may still have it. */
export function focusCanvasMainWebview(): Promise<void> {
  return tauriInvoke("focus_canvas_main_webview");
}
