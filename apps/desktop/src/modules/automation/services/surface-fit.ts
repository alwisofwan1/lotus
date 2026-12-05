import { LAYOUT_BOUNDS } from "@/modules/workspace-shell/services/layout-preferences";
import { SPLIT_HANDLE_SIZE } from "@/modules/workspace-shell/services/split-sizing";

/**
 * How the list and the open item fit the room the host gives them. Automations is mounted in hosts
 * of very different widths — the whole Code column, a Chat column beside its rail, a Canvas side
 * panel — so it decides from its OWN measured width, never the window's.
 *
 * There is no sidebar: the views are tabs in the surface's top bar, so only list + pane share it.
 *
 * - pane `inline`: list | pane side by side. Today opens its first item here on its own.
 * - pane `overlay`: no room for both at their minimums; the pane slides over the list when
 *   something is opened, and steps back to the list (list → item, as in the Dock).
 *
 * A width of 0 is "not measured yet" (first paint, tests): inline, so nothing jumps.
 */

/** The list is never squeezed below this; the pane gives way first. */
export const FEED_MIN = 360;

export interface SurfaceFit {
  pane: "inline" | "overlay";
}

/** Below this, list + pane cannot both sit at their minimums. */
export const PANE_OVERLAY_BELOW = FEED_MIN + LAYOUT_BOUNDS.automationPaneWidth.min + SPLIT_HANDLE_SIZE;

export function surfaceFit(width: number): SurfaceFit {
  return { pane: width > 0 && width < PANE_OVERLAY_BELOW ? "overlay" : "inline" };
}
