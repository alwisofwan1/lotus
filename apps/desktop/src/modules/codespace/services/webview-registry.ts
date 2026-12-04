"use client";

import { closeLiveBrowser } from "@/modules/chat/ui/live-browsers";
import type { GridCell } from "@/modules/codespace/components/types";

/** The Chat Preview browser slot a Code Browser pane runs in: one per pane, pane ids are unique. */
export function codeBrowserSlot(paneId: string): string {
  return `code-${paneId}`;
}

/** Closes the browsers of a workspace's Browser panes, when the workspace closes. */
export function destroyCodeSpaceWorkspaceWebviews(cells: readonly GridCell[]): void {
  for (const cell of cells) {
    if (cell.type !== "browser") continue;
    void closeLiveBrowser(codeBrowserSlot(cell.id)).catch(() => {});
  }
}
