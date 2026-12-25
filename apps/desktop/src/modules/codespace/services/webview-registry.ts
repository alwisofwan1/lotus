"use client";

import { codeSlot } from "@/modules/browser/domain/page-id";
import { closePage } from "@/modules/browser/store/pages";
import { tabsOf } from "@/modules/browser/store/preview-tabs-store";
import type { BrowserCellData, GridCell } from "@/modules/codespace/components/types";

/** The slot of the page a Browser pane shows now: its own, or its chat's tab on screen. */
export function browserSlotOf(cell: BrowserCellData): string {
  return cell.chatId ? tabsOf(cell.chatId).on : codeSlot(cell.id);
}

/** Closes the browsers of a workspace's Browser panes, when the workspace closes. */
export function destroyCodeSpaceWorkspaceWebviews(cells: readonly GridCell[]): void {
  for (const cell of cells) {
    // A chat's own browser stays: its chat still has it.
    if (cell.type !== "browser" || cell.chatId) continue;
    void closePage(codeSlot(cell.id)).catch(() => {});
  }
}
