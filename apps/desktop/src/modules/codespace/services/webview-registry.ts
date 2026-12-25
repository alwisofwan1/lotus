"use client";

import { closeLiveBrowser } from "@/modules/browser/native/live-browsers";
import { tabsOf } from "@/modules/browser/store/preview-tabs-store";
import type { BrowserCellData, GridCell } from "@/modules/codespace/components/types";

/** The Chat Preview browser slot a Code Browser pane runs in: one per pane, pane ids are unique. */
export function codeBrowserSlot(paneId: string): string {
  return `code-${paneId}`;
}

/** The slot of the page a Browser pane shows now: its own, or its chat's tab on screen. */
export function browserSlotOf(cell: BrowserCellData): string {
  return cell.chatId ? tabsOf(cell.chatId).on : codeBrowserSlot(cell.id);
}

/** Closes the browsers of a workspace's Browser panes, when the workspace closes. */
export function destroyCodeSpaceWorkspaceWebviews(cells: readonly GridCell[]): void {
  for (const cell of cells) {
    // A chat's own browser stays: its chat still has it.
    if (cell.type !== "browser" || cell.chatId) continue;
    void closeLiveBrowser(codeBrowserSlot(cell.id)).catch(() => {});
  }
}
