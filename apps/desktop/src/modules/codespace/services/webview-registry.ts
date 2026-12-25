"use client";

import { codeSlot } from "@/modules/browser/domain/page-id";
import { closeBrowser, tabsOf } from "@/modules/browser/store/preview-tabs-store";
import type { BrowserCellData, GridCell } from "@/modules/codespace/components/types";

/** The slot of the page a Browser pane shows now: its tab on screen. */
export const browserSlotOf = (cell: BrowserCellData): string => tabsOf(cell.chatId ?? codeSlot(cell.id)).on;

/** Closes the browsers of a workspace's Browser panes, when the workspace closes. */
export function destroyCodeSpaceWorkspaceWebviews(cells: readonly GridCell[]): void {
  for (const cell of cells) {
    // A chat's own browser stays: its chat still has it.
    if (cell.type !== "browser" || cell.chatId) continue;
    closeBrowser(codeSlot(cell.id));
  }
}
