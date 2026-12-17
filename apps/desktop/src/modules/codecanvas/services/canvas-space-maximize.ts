import type { Node } from "@xyflow/react";
import { GRID_GAP, isTiledCanvasNode, type ArrangeBox } from "./canvas-arrange";
import { focusCanvasLayout } from "./canvas-focus-layout";
import { frameNodeFocusLayout } from "./canvas-frame-focus";
import { FRAME_LABEL_INSET } from "./canvas-frame-geometry";
import { frameBoxOf } from "./canvas-frame-space";
import { frameIdOf, frameMembers, framesInOrder } from "./canvas-frames";
import { canvasSpaceFocusStore } from "./canvas-space-focus-store";

/**
 * Maximize one pane inside a focused Space. This is NOT a second focus system: it is the layout node
 * focus (useCanvasFocusMode) uses when its hero belongs to the Space in Focus. Snapshot on entry,
 * restore on exit, hero swap, Esc and the re-tile on create/close all stay with node focus.
 *
 * The hero fills the Space area (the visible area under the Frame's label band). The other window
 * members keep their own size and step aside to the right, past the edge of the screen: they move but
 * never resize, so their terminals are not reflowed to a sliver. The move rides the arrange glide (real
 * positions, no transform scale), so a native browser node follows its box the same way it does for
 * arrange; with motion off the glide is 0 ms and nothing travels.
 */

type LayoutBounds = { minX: number; minY: number; width: number; height: number };

export interface NodeFocusLayout {
  boxes: Map<string, ArrangeBox>;
  /** What the camera frames. Only set by the maximize layout: the panes that stepped aside stay off it. */
  bounds?: LayoutBounds;
}

/**
 * How far right of the Space the other panes park, in flow px. The camera frames the Space at about
 * zoom 1 (fit is measured in zoom-1 screen px), so one full Space width past its edge is off-screen even
 * with the Dock open. The floor keeps a tiny fit from parking them in view.
 */
const ASIDE_MIN_GAP = 480;

export function spaceMaximizeLayout(
  nodes: readonly Node[],
  heroId: string,
  fit: { width: number; height: number },
): Required<NodeFocusLayout> | null {
  const hero = nodes.find((n) => n.id === heroId);
  const frameId = hero ? frameIdOf(hero) : undefined;
  const frame = frameId ? framesInOrder(nodes).find((f) => f.id === frameId) : undefined;
  if (!hero || !frame || !isTiledCanvasNode(hero)) return null;

  const { x, y } = frame.position;
  const top = y + FRAME_LABEL_INSET;
  const boxes = new Map<string, ArrangeBox>();
  boxes.set(frame.id, { x, y, width: fit.width, height: fit.height });
  boxes.set(hero.id, { x, y: top, width: fit.width, height: Math.max(1, fit.height - FRAME_LABEL_INSET) });

  const asideX = x + fit.width + Math.max(fit.width, ASIDE_MIN_GAP);
  let asideY = top;
  const others = frameMembers(nodes, frame.id)
    .filter((n) => n.id !== heroId && isTiledCanvasNode(n))
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
  for (const node of others) {
    const { w, h } = frameBoxOf(node);
    boxes.set(node.id, { x: asideX, y: asideY, width: w, height: h });
    asideY += h + GRID_GAP;
  }
  return { boxes, bounds: { minX: x, minY: y, width: fit.width, height: fit.height } };
}

/**
 * The node focus layout for `heroId`: maximize when the hero is a member of `spaceFrameId` (the Space in
 * Focus), else hero + rail inside the hero's Frame (decision 41), else hero + rail over the whole canvas.
 */
export function nodeFocusLayout(
  nodes: readonly Node[],
  heroId: string,
  fit: { width: number; height: number },
  spaceFrameId: string | null,
): NodeFocusLayout {
  const hero = nodes.find((n) => n.id === heroId);
  if (spaceFrameId && hero && frameIdOf(hero) === spaceFrameId) {
    const maximized = spaceMaximizeLayout(nodes, heroId, fit);
    if (maximized) return maximized;
  }
  return { boxes: frameNodeFocusLayout(nodes, heroId, fit)?.boxes ?? focusCanvasLayout([...nodes], heroId, { fit }) };
}

/** {@link nodeFocusLayout} against the live Space Focus store; what useCanvasNodes.applyFocusLayout calls. */
export const focusLayoutForHero = (nodes: readonly Node[], heroId: string, fit: { width: number; height: number }) =>
  nodeFocusLayout(nodes, heroId, fit, canvasSpaceFocusStore.get().frameId);
