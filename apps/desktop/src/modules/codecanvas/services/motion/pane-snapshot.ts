import type { Node } from "@xyflow/react";
import { captureBrowserPageSnapshot, capturePaneSnapshot } from "@/lib/tauri/pane-snapshot";
import type { GenieRect } from "../canvas-genie";

/**
 * Real pictures of a pane as it is on screen (the native window snapshot, plus a Browser Node's page, which is a
 * separate native view). Shared by the minimize flight (CanvasSpaceMinimizeLayer) and the pane drag
 * (CanvasSpacePaneDrag). Bytes only, nothing is written to disk.
 */

/** The pane header's share of the pane's height: the chip shows the body only. */
export function headerFracOf(pane: HTMLElement, S: GenieRect): number {
  const header = pane.querySelector(".pane-header, .canvas-node-header") ?? pane.querySelector("header");
  if (!header || S.height <= 0) return 0;
  return Math.min(0.3, Math.max(0, (header.getBoundingClientRect().bottom - S.top) / S.height));
}

/** A Browser Node's page: a separate native view, so the window snapshot shows a black hole where it sits. */
export async function pageSnapshotOf(node: Node | undefined): Promise<ImageBitmap | null> {
  if (node?.type !== "browser") return null;
  const parent = (node.data as { parentTerminalId?: unknown } | undefined)?.parentTerminalId;
  try {
    return await createImageBitmap(await captureBrowserPageSnapshot(typeof parent === "string" && parent ? parent : node.id, 300));
  } catch {
    return null;
  }
}

/** The window picture with the page drawn into its hole (`.cbk-webview-target`), for the flight. */
export function withPage(shot: ImageBitmap, page: ImageBitmap, pane: HTMLElement, S: GenieRect): HTMLCanvasElement | ImageBitmap {
  const hole = pane.querySelector(".cbk-webview-target")?.getBoundingClientRect();
  if (!hole || hole.width <= 0 || S.width <= 0) return shot;
  const canvas = document.createElement("canvas");
  canvas.width = shot.width;
  canvas.height = shot.height;
  const g = canvas.getContext("2d");
  if (!g) return shot;
  const k = shot.width / S.width;
  g.drawImage(shot, 0, 0);
  g.drawImage(page, (hole.left - S.left) * k, (hole.top - S.top) * k, hole.width * k, hole.height * k);
  return canvas;
}

/** A real picture of the pane as it is on screen now; null when the native call is slow or unavailable. */
export async function snapshotOf(S: GenieRect): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(await capturePaneSnapshot(S, 300));
  } catch {
    return null;
  }
}
