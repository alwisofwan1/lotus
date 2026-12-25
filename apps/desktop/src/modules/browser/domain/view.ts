import type { ViewportMode } from "@/lib/browser-viewport";

/** How a page is shown: its viewport and zoom (#371). */
export interface BrowserView {
  mode: ViewportMode;
  rotated: boolean;
  /** The bar's zoom; a device frame sets its own fit instead. */
  zoom: number;
}

export const DEFAULT_VIEW: BrowserView = { mode: "auto", rotated: false, zoom: 1 };
