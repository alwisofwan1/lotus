import { codeSlot } from "@/modules/browser/domain/page-id";
import { addressOf } from "@/modules/browser/domain/preview";
import { startAt, tabsOf } from "@/modules/browser/store/preview-tabs-store";
import { adoptNotes } from "@/modules/browser/store/design-notes-store";
import type { GridCell } from "@/modules/codespace/components/types";
import { browserPaneForLink } from "./browser-link";

/** The browser in Browser pane `paneId`: its own tabs, or its chat's. A pane just added is not in `cells` yet. */
export function browserInPane(cells: readonly GridCell[], paneId: string): string {
  const cell = cells.find((it) => it.id === paneId);
  return (cell?.type === "browser" && cell.chatId) || codeSlot(paneId);
}

/** The browsers the agent in `paneId` may use in its workspace, the one it works in first. */
export function browsersForAgent(cells: readonly GridCell[], paneId: string | null): string[] {
  const first = browserPaneForLink(cells, paneId);
  const own = cells.flatMap((cell) => (cell.type === "browser" && !cell.chatId ? [cell] : []));
  // A pane not drawn yet since Lotus started still has its address in the workspace.
  own.forEach((cell) => startAt(codeSlot(cell.id), addressOf(cell.url)));
  return own.sort((a, b) => Number(b.id === first) - Number(a.id === first)).map((cell) => codeSlot(cell.id));
}

/** The notes on every page of a Browser pane go to its new agent. */
export function adoptPaneNotes(paneId: string, agentId: string): void {
  tabsOf(codeSlot(paneId)).tabs.forEach((tab) => adoptNotes(tab.slot, agentId));
}
