import { createDragGhost } from "./drag-ghost";
import { easeShare, type Box } from "./drag-math";

/** Share of the way left that the picture moves in one 60 Hz frame: the drag's landing, so all of them feel alike. */
const LAND_K = 0.26;

/**
 * The minimize button and a chip click move the pane with the SAME picture and motion as a drag drop
 * (mockups/canvas-drag-to-topbar.html): one picture of the pane eases from `from` to `to` (position and size, an
 * exponential ease, so a long trip and a short one both settle softly) and turns into a chip on the way. It
 * replaced the arc flight of mockups/canvas-minimize-chips.html.
 *
 * Resolves the frame it lands; the picture stays two frames more, so the pane or chip it hands over to shows first.
 */
export function flyGhost(opts: {
  doc: Document;
  from: Box;
  to: Box;
  /** The pane's own size on screen: the picture is drawn at it and scaled to cover the box. */
  full: { width: number; height: number };
  picture: CanvasImageSource | null;
  headerFrac: number;
  surface: string;
  kind: "terminal" | "web" | "note";
}): Promise<void> {
  const { doc, from, to } = opts;
  const view = doc.defaultView ?? window;
  const ghost = createDragGhost(doc, opts.full, from, opts.surface, opts.kind);
  if (opts.picture) ghost.setPicture(opts.picture, opts.headerFrac);
  const cur = { ...from };
  let last = 0;
  return new Promise((resolve) => {
    const tick = (t: number) => {
      const k = easeShare(LAND_K, Math.min(48, last ? t - last : 16.7));
      last = t;
      cur.left += (to.left - cur.left) * k;
      cur.top += (to.top - cur.top) * k;
      cur.width += (to.width - cur.width) * k;
      cur.height += (to.height - cur.height) * k;
      const left = Math.abs(to.left - cur.left) + Math.abs(to.top - cur.top) + Math.abs(to.width - cur.width) + Math.abs(to.height - cur.height);
      if (left < 1.2) {
        ghost.paint(to);
        resolve();
        view.requestAnimationFrame(() => view.requestAnimationFrame(() => ghost.remove()));
        return;
      }
      ghost.paint(cur);
      view.requestAnimationFrame(tick);
    };
    view.requestAnimationFrame(tick);
  });
}
