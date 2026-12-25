import { VIEWPORT_MODES, ZOOM_STEPS, type ViewportMode } from "@/lib/browser-viewport";

/** How a page is shown: its viewport and zoom (#371). */
export interface BrowserView {
  mode: ViewportMode;
  rotated: boolean;
  /** The bar's zoom; a device frame sets its own fit instead. */
  zoom: number;
}

export const DEFAULT_VIEW: BrowserView = { mode: "auto", rotated: false, zoom: 1 };

export const isDefaultView = ({ mode, rotated, zoom }: BrowserView): boolean => mode === DEFAULT_VIEW.mode && rotated === DEFAULT_VIEW.rotated && zoom === DEFAULT_VIEW.zoom;

/** A view that was kept; null when it is none, or not one Lotus can show. */
export function readView(kept: unknown): BrowserView | null {
  const it = kept as BrowserView | null | undefined;
  if (typeof it !== "object" || it === null || !VIEWPORT_MODES.includes(it.mode) || typeof it.zoom !== "number") return null;
  if (!(it.zoom >= ZOOM_STEPS[0] && it.zoom <= ZOOM_STEPS[ZOOM_STEPS.length - 1])) return null;
  return { mode: it.mode, rotated: it.rotated === true, zoom: it.zoom };
}
