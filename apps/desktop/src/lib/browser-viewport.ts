// Viewport modes shared by every Lotus Browser: the Chat Preview, a Code pane browser and the
// Canvas browser node (Lotus Task #371). Pure: sizes in, a frame and a zoom out.

export type ViewportMode = "auto" | "desktop" | "tablet" | "mobile";
export type DeviceMode = Exclude<ViewportMode, "auto">;

export interface ViewportPreset {
  width: number;
  height: number;
  label: string;
}

/** The device sizes, in CSS pixels. Canvas reads the same table (browser-node-responsive.ts). */
export const VIEWPORT_PRESETS: Record<DeviceMode, ViewportPreset> = {
  desktop: { width: 1440, height: 900, label: "Desktop" },
  tablet: { width: 820, height: 1180, label: "Tablet" },
  mobile: { width: 390, height: 844, label: "Mobile" },
};

export const VIEWPORT_MODES: readonly ViewportMode[] = ["auto", "desktop", "tablet", "mobile"];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A device drawn inside the page box: where the native page goes, and the zoom that fits it. */
export interface ViewportFrame extends Rect {
  /** The page's zoom: the device's CSS width laid out in `width` window pixels. */
  scale: number;
  deviceWidth: number;
  deviceHeight: number;
  label: string;
}

/** Room around the frame, and below it for its caption. */
const GUTTER = 12;
const CAPTION = 30;
const MIN_SCALE = 0.25;

/** The device's size, turned on its side when `rotated`. */
export function deviceSize(mode: DeviceMode, rotated: boolean): { width: number; height: number } {
  const { width, height } = VIEWPORT_PRESETS[mode];
  return rotated ? { width: height, height: width } : { width, height };
}

/**
 * Where a device frame sits inside `box`, centred and scaled down to fit (never up). `null` for
 * Auto: the page fills the box.
 */
export function viewportFrame(mode: ViewportMode, rotated: boolean, box: Rect): ViewportFrame | null {
  if (mode === "auto") return null;
  const { width: deviceWidth, height: deviceHeight } = deviceSize(mode, rotated);
  const roomWidth = Math.max(1, box.width - GUTTER * 2);
  const roomHeight = Math.max(1, box.height - GUTTER - CAPTION);
  const scale = Math.max(MIN_SCALE, Math.min(1, roomWidth / deviceWidth, roomHeight / deviceHeight));
  const width = Math.round(deviceWidth * scale);
  const height = Math.round(deviceHeight * scale);
  return {
    x: Math.round(box.x + (box.width - width) / 2),
    y: Math.round(box.y + GUTTER + Math.max(0, (roomHeight - height) / 2)),
    width,
    height,
    scale: Math.round(scale * 1000) / 1000,
    deviceWidth,
    deviceHeight,
    label: VIEWPORT_PRESETS[mode].label,
  };
}

/** The bar's zoom steps, as a browser's ⌘+ / ⌘−. */
export const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

export function stepZoom(zoom: number, direction: "in" | "out"): number {
  if (direction === "in") return ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001) ?? ZOOM_STEPS[0];
}

export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

/** What an agent asks to change (`lotus_browser_viewport`); a missing or null field stays. */
export interface ViewChange {
  mode?: ViewportMode | null;
  rotated?: boolean | null;
  zoom?: number | null;
}

interface ViewLike {
  mode: ViewportMode;
  rotated: boolean;
  zoom: number;
}

/** The view after `change`, as the strip would make it: a new size starts upright, Auto never turns. */
export function applyViewChange<T extends ViewLike>(current: T, change: ViewChange): T {
  const mode = change.mode ?? current.mode;
  const rotated = mode === "auto" ? false : (change.rotated ?? (mode === current.mode ? current.rotated : false));
  const zoom = change.zoom ?? current.zoom;
  return { ...current, mode, rotated, zoom };
}

/** The CSS size the page lays out at: the device's, or the page box at this zoom in Auto. */
export function viewportCssSize(view: ViewLike, box: { width: number; height: number }): { width: number; height: number } {
  if (view.mode !== "auto") return deviceSize(view.mode, view.rotated);
  const zoom = view.zoom > 0 ? view.zoom : 1;
  return { width: Math.round(box.width / zoom), height: Math.round(box.height / zoom) };
}
