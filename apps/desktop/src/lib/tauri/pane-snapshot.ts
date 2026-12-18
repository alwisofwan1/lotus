import { tauriInvoke } from "@/lib/tauri/runtime";
import { toWindowRect } from "@/lib/ui-zoom";

/**
 * A JPEG of what the app window shows inside `rect` (a DOM rect, CSS px), taken natively (WKWebView
 * takeSnapshot, src-tauri canvas_browser_screenshot/pane_snapshot.rs). A native child webview (a Browser Node's
 * page) is a separate view and is not in it. Rejects after `timeoutMs`.
 */
export async function capturePaneSnapshot(rect: { left: number; top: number; width: number; height: number }, timeoutMs = 400): Promise<Blob> {
  const r = toWindowRect({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
  const bytes = await tauriInvoke<ArrayBuffer | number[]>("capture_pane_snapshot", { rect: r, timeoutMs });
  return new Blob([bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes)], { type: "image/jpeg" });
}

/** A PNG of a Browser Node's native page (full viewport): the window snapshot cannot see it. Bytes only, no file. */
export async function captureBrowserPageSnapshot(nativeBrowserId: string, timeoutMs = 400): Promise<Blob> {
  const rect = { x: 0, y: 0, width: 0, height: 0 };
  const bytes = await tauriInvoke<ArrayBuffer | number[]>("capture_pane_snapshot", { rect, timeoutMs, browserId: nativeBrowserId });
  return new Blob([bytes instanceof ArrayBuffer ? bytes : new Uint8Array(bytes)], { type: "image/png" });
}
