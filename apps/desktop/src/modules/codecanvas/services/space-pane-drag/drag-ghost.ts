import { chipness, type Box } from "./drag-math";

/** The app icon a chip wears on its corner (CanvasSpaceThumb ChipBadge, lucide shapes), as plain SVG. */
const BADGE: Record<"terminal" | "web" | "note", string> = {
  terminal: '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 11 2-2-2-2"/><path d="M11 13h4"/><rect width="18" height="18" x="3" y="3" rx="2"/></svg>',
  web: '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>',
  note: '<svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 6H3"/><path d="M15 12H3"/><path d="M17 18H3"/></svg>',
};

/**
 * The picture that follows the pointer while a pane is dragged in Space Focus (mockups/canvas-drag-to-topbar.html).
 * One fixed element on top of the window (above the Top Bar, so it can turn into a chip there), holding ONE
 * canvas with the pane's picture at the pane's full size, scaled to cover the ghost's box: position and size
 * change every frame, the picture is never redrawn. The other Browser panes park their native views while it is
 * up (pane-drag-controller freezeBrowsers), or their pages would draw over it.
 */
export interface DragGhost {
  /** Swap in a better picture (the native snapshot arrives after the drag has begun). */
  setPicture(picture: CanvasImageSource, headerFrac: number): void;
  paint(box: Box): void;
  setCaption(text: string | null): void;
  /** Fade it out over `ms` (a drop on another Space's pill). */
  fade(ms: number): void;
  remove(): void;
}

export function createDragGhost(
  doc: Document,
  full: { width: number; height: number },
  from: Box,
  surface: string,
  kind: keyof typeof BADGE,
): DragGhost {
  const el = doc.createElement("div");
  el.className = "canvas-pane-drag-ghost";
  el.setAttribute("aria-hidden", "true");
  el.style.background = surface;
  const canvas = doc.createElement("canvas");
  canvas.className = "canvas-pane-drag-picture";
  canvas.style.width = `${full.width}px`;
  canvas.style.height = `${full.height}px`;
  el.appendChild(canvas);
  // Outside the clipped ghost, so it can sit on the corner like a chip's badge.
  const badge = doc.createElement("span");
  badge.className = "canvas-pane-drag-badge canvas-space-thumb-badge";
  badge.dataset.kind = kind;
  badge.setAttribute("aria-hidden", "true");
  badge.innerHTML = BADGE[kind];
  const caption = doc.createElement("div");
  caption.className = "canvas-pane-drag-caption";
  caption.setAttribute("aria-hidden", "true");
  doc.body.append(el, badge, caption);
  let header = 0;
  let last = from;

  const ghost: DragGhost = {
    setPicture(picture, headerFrac) {
      const dpr = doc.defaultView?.devicePixelRatio || 1;
      canvas.width = Math.round(full.width * dpr);
      canvas.height = Math.round(full.height * dpr);
      const g = canvas.getContext("2d");
      if (!g) return;
      g.imageSmoothingQuality = "high";
      g.drawImage(picture, 0, 0, canvas.width, canvas.height);
      header = headerFrac;
      ghost.paint(last);
    },
    paint(box) {
      last = box;
      const c = chipness(box.width, full);
      el.style.transform = `translate3d(${box.left}px, ${box.top}px, 0)`;
      el.style.width = `${box.width}px`;
      el.style.height = `${box.height}px`;
      el.style.borderRadius = `${14 - 6 * c}px`;
      // Cover from the top-left; as a chip it leaves the pane header out (like the Top Bar chip).
      const s = Math.max(box.width / full.width, box.height / ((1 - header * c) * full.height));
      canvas.style.transform = `translateY(${-header * c * full.height * s}px) scale(${s})`;
      badge.style.transform = `translate3d(${box.left - 6}px, ${box.top - 6}px, 0)`;
      badge.style.opacity = c > 0.7 ? "1" : "0";
      caption.style.transform = `translate3d(${box.left + box.width / 2}px, ${box.top + box.height + 10}px, 0) translateX(-50%)`;
    },
    setCaption(text) {
      caption.textContent = text ?? "";
      caption.toggleAttribute("data-on", Boolean(text));
    },
    fade(ms) {
      for (const part of [el, badge]) {
        if (typeof part.animate === "function") part.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: "ease-in", fill: "forwards" });
      }
    },
    remove() {
      el.remove();
      badge.remove();
      caption.remove();
    },
  };
  ghost.paint(from);
  return ghost;
}
