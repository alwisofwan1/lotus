import type { FrameSplit } from "../services/canvas-frame-split-data";
import type { CanvasNodePosition, CanvasNodeSize } from "./canvas";

/** A Frame: a named, coloured region painted behind its members (array order). Persisted. */
export interface CanvasFrameNodeRecord {
  type: "frame";
  id: string;
  position: CanvasNodePosition;
  size: CanvasNodeSize;
  title: string;
  /** Named palette colour id; absent = the default tint. */
  colorId?: string;
  /** Set when this Frame replaced an agent-drawn diagram's frame rect, so edit-in-place still finds the diagram. */
  diagramId?: string;
  /** Id of the Lotus task whose agent-spawned cells this Frame groups; lets later spawns find it after reload. */
  taskKey?: string;
  /** Space Focus split: pane order and dragged sizes, an input to the member tiling (canvas-frame-split.ts). */
  split?: FrameSplit;
  /** A Board: a Space to draw in (canvas-board-space.ts). Never tiled, shows the tool rail. */
  board?: true;
}
