/**
 * Tool Rail slot model: eleven tools fold into six slots. Two slots are groups (Shape, Pen) that
 * show their last-used tool. Pure, so the rail's click rules are testable without a DOM.
 */
import type { CanvasTool } from "./canvas-tool";

export type CanvasToolGroupId = "shape" | "pen";

export const CANVAS_TOOL_GROUPS: Record<CanvasToolGroupId, readonly CanvasTool[]> = {
  shape: ["rectangle", "diamond", "ellipse", "arrow", "line"],
  pen: ["draw", "eraser"],
};

export type CanvasToolLastUsed = Record<CanvasToolGroupId, CanvasTool>;

export const DEFAULT_LAST_USED: CanvasToolLastUsed = { shape: "rectangle", pen: "draw" };

export function groupOfTool(tool: CanvasTool): CanvasToolGroupId | null {
  for (const id of Object.keys(CANVAS_TOOL_GROUPS) as CanvasToolGroupId[]) {
    if (CANVAS_TOOL_GROUPS[id].includes(tool)) return id;
  }
  return null;
}

/** Remember `tool` as its group's last-used tool. Returns the same object when nothing changes. */
export function rememberTool(lastUsed: CanvasToolLastUsed, tool: CanvasTool): CanvasToolLastUsed {
  const group = groupOfTool(tool);
  if (!group || lastUsed[group] === tool) return lastUsed;
  return { ...lastUsed, [group]: tool };
}

export type GroupClickResult = { kind: "select"; tool: CanvasTool } | { kind: "toggle-flyout" };

/**
 * Click rule for a group button: when the group is not active, a click picks its last-used tool.
 * When the group is already active, a second click toggles the flyout. One rule, the same for
 * mouse and keyboard (Enter/Space), so no long-press or hidden hit target is needed.
 */
export function resolveGroupClick(
  group: CanvasToolGroupId,
  activeTool: CanvasTool,
  lastUsed: CanvasToolLastUsed,
): GroupClickResult {
  if (groupOfTool(activeTool) === group) return { kind: "toggle-flyout" };
  return { kind: "select", tool: lastUsed[group] };
}
