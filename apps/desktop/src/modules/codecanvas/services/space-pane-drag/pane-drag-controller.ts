import type { Node } from "@xyflow/react";
import { canvasSpaceDragStore } from "../canvas-space-drag-store";
import { canvasSpaceMinimizeStore, spaceChipFaces } from "../canvas-space-minimize-store";
import { canvasSpaceSplitStore } from "../canvas-space-split-store";
import { paneLabel } from "../canvas-space-minimize";
import { canvasMotionEnabled } from "../canvas-motion";
import { acquireCanvasOcclusion } from "../canvas-occlusion-store";
import { drawPaneBitmap, paneColors, panePicture } from "../motion/pane-bitmap";
import { chipKind } from "../motion/chip-picture";
import { headerFracOf, pageSnapshotOf, snapshotOf, withPage } from "../motion/pane-snapshot";
import { createDragGhost, type DragGhost } from "./drag-ghost";
import { BAR_BAND_PX, cardSize, easeShare, GHOST_CHIP, insertIndexAt, type Box, type DropZone } from "./drag-math";
import { clearSlides, previewSplit, slidePanes, visibleInOrder } from "./split-preview";

/**
 * Drag a pane in Space Focus, Dia style (mockups/canvas-drag-to-topbar.html, approved 2026-12-19):
 *
 * - hold a pane's grip and move: the pane lifts into a card under the pointer, its seat stays empty;
 * - over the Space: the other panes slide to the new order (a preview, nothing is written), drop = reorder;
 * - over the Top Bar: the card turns into a chip and a seat opens in the chip row, drop = minimize there;
 * - over another Space's pill: the pill lights up, drop = move the pane to that Space;
 * - drag a chip down into the Space: it grows into a card and a seat opens, drop = restore it there.
 *
 * Every drop is ONE write (a split through canvasSpaceSplitStore, a minimize or restore through the minimize
 * store, a move through canvasSpaceDragStore.requestMove), so it is one undo step. Escape or a lost pointer
 * sends the pane home. Pointer events only: HTML5 drag and drop never reaches the page in this Tauri window.
 *
 * Only the grip at the start of a header starts it (PaneGrip). A press there also stops the `mousedown` React Flow
 * would start a node drag with: in a Space the panes are tiled, so moving a pane freely never made sense there.
 */

/** Only the grip at the start of a pane header (PaneGrip) starts a drag: the rest of the header keeps its clicks. */
const GRIP = "[data-pane-grip]";
const SLOP_PX = 4;
const EASE = "cubic-bezier(.16,1,.3,1)";
const SLIDE_MS = 300;
/** The lift waits this long at most for the pane's real picture, so the ghost never starts as a drawn stand-in. */
const PICTURE_WAIT_MS = 160;

export interface PaneDragLive {
  nodes: Node[];
  flowToScreen: (p: { x: number; y: number }) => { x: number; y: number };
  zoom: () => number;
  /** The Top Bar Focus slot: the band above its bottom edge is the drop zone for a minimize. */
  slot: HTMLElement | null;
}

interface Pictures {
  shot: ImageBitmap | null;
  page: ImageBitmap | null;
  flying: CanvasImageSource | null;
  headerFrac: number;
}

interface Press {
  kind: "pane" | "chip";
  id: string;
  x: number;
  y: number;
  el: HTMLElement;
  pictures: Promise<Pictures> | null;
  /** The pictures once they are in. */
  ready?: Pictures;
}

interface Drag {
  kind: "pane" | "chip";
  id: string;
  full: { width: number; height: number };
  grab: { gx: number; gy: number };
  cur: Box & { gx: number; gy: number };
  px: number;
  py: number;
  zone: DropZone;
  ghost: DragGhost;
  seat: HTMLElement;
  /** Where it came from (screen): the pane's box, or the chip. */
  home: Box;
  /** The preview in the Space, when one is shown. */
  index: number | null;
  order: string[] | null;
  split: ReturnType<typeof previewSplit>;
  /** The other panes' boxes in the preview (screen), for hit-testing a stable place. */
  others: Box[];
  pictures: Promise<Pictures> | null;
  chip: HTMLElement | null;
  hot: HTMLElement | null;
  landing: { rect: Box; resolve: () => void } | null;
  /** The other Browser panes, shown as stills with their native views parked (see `freezeBrowsers`). */
  thaw: (() => void) | null;
  /** Released: the pointer no longer steers it (a minimize drop waits for its pictures first). */
  dropped: boolean;
}

const rectOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};
const escapeId = (id: string) => id.replace(/["\\]/g, "\\$&");

/** Starts listening on the document; returns the cleanup. */
export function attachPaneDrag(opts: { host: HTMLElement; frameId: string; live: () => PaneDragLive }): () => void {
  const { host, frameId, live } = opts;
  const doc = host.ownerDocument;
  const view = doc.defaultView ?? window;
  let press: Press | null = null;
  let drag: Drag | null = null;
  let last = 0;
  let raf = 0;

  const paneEl = (id: string) => host.querySelector<HTMLElement>(`.react-flow__node[data-id="${escapeId(id)}"]`);
  // Split order: the preview's index counts the other panes in this order.
  const visibleIds = () => visibleInOrder(live().nodes, frameId);
  const nodeOf = (id: string) => live().nodes.find((n) => n.id === id);
  const toScreen = (b: { x: number; y: number; width: number; height: number }): Box => {
    const p = live().flowToScreen({ x: b.x, y: b.y });
    const z = live().zoom();
    return { left: p.x, top: p.y, width: b.width * z, height: b.height * z };
  };
  const flowSize = (id: string) => {
    const n = nodeOf(id);
    const w = Number(n?.width ?? n?.measured?.width ?? 0);
    const h = Number(n?.height ?? n?.measured?.height ?? 0);
    return { width: w, height: h };
  };

  /** A press on a pane's grip: the pane, when it is a visible member of the Space in Focus. */
  const headerTarget = (target: EventTarget | null): { id: string; el: HTMLElement } | null => {
    if (!(target instanceof Element)) return null;
    const grip = target.closest(GRIP);
    const el = grip?.closest<HTMLElement>(".react-flow__node");
    if (!grip || !el || !host.contains(el)) return null;
    const id = el.dataset.id ?? "";
    return visibleIds().includes(id) ? { id, el } : null;
  };

  /** Pictures taken at the press, before anything moves (a snapshot after the lift would show the empty seat). */
  const takePictures = async (id: string, el: HTMLElement): Promise<Pictures> => {
    const S = rectOf(el);
    const [shot, page] = await Promise.all([snapshotOf(S), pageSnapshotOf(nodeOf(id))]);
    const flying = shot && page ? withPage(shot, page, el, S) : (shot ?? page);
    return { shot, page, flying, headerFrac: page && !shot ? 0 : headerFracOf(el, S) };
  };

  const barBottom = () => {
    const slot = live().slot;
    if (!slot) return BAR_BAND_PX;
    return Math.max(BAR_BAND_PX, slot.getBoundingClientRect().bottom + 12);
  };
  const zoneAt = (x: number, y: number): DropZone & { el?: HTMLElement } => {
    const pill = doc.elementFromPoint(x, y)?.closest<HTMLElement>("[data-frame-id]");
    const id = pill?.dataset.frameId;
    if (pill && id && id !== frameId && nodeOf(id)?.data.board === true) return { type: "refused" };
    if (pill && id && id !== frameId) return { type: "frame", frameId: id, el: pill };
    return y < barBottom() ? { type: "bar" } : { type: "space" };
  };
  const canMinimize = () => visibleIds().length >= 2;

  /**
   * A Browser pane's page is a native view drawn above the whole page, so the ghost would pass UNDER it. While a
   * pane is dragged, every other Browser pane in the Space shows a still of its page and its native view parks
   * (the same signal a modal uses). The stills go in first, so the swap shows nothing; they leave a little after
   * the native views are back, since those draw over them anyway.
   */
  const freezeBrowsers = async (d: Drag): Promise<void> => {
    const browsers = visibleIds().filter((id) => id !== d.id && nodeOf(id)?.type === "browser");
    if (browsers.length === 0) return;
    const shots = await Promise.all(browsers.map(async (id) => ({ id, page: await pageSnapshotOf(nodeOf(id)) })));
    if (drag !== d) return;
    const stills: HTMLElement[] = [];
    for (const { id, page } of shots) {
      const target = paneEl(id)?.querySelector<HTMLElement>(".chat-stage-page");
      if (!page || !target) continue;
      const still = doc.createElement("canvas");
      still.className = "canvas-pane-drag-still";
      still.width = page.width;
      still.height = page.height;
      still.getContext("2d")?.drawImage(page, 0, 0);
      target.appendChild(still);
      stills.push(still);
    }
    const release = acquireCanvasOcclusion("space-pane-drag");
    d.thaw = () => {
      release();
      view.setTimeout(() => stills.forEach((s) => s.remove()), 400);
    };
  };

  // ── The ghost's motion: position and size ease toward a target every frame ──
  const tick = (t: number) => {
    raf = 0;
    const d = drag;
    if (!d) return;
    const dt = Math.min(48, last ? t - last : 16.7);
    last = t;
    const c = d.cur;
    const k = easeShare(d.landing ? 0.26 : 0.24, dt);
    if (d.landing) {
      const r = d.landing.rect;
      c.left += (r.left - c.left) * k;
      c.top += (r.top - c.top) * k;
      c.width += (r.width - c.width) * k;
      c.height += (r.height - c.height) * k;
      if (Math.abs(r.left - c.left) + Math.abs(r.top - c.top) + Math.abs(r.width - c.width) + Math.abs(r.height - c.height) < 1.2) {
        Object.assign(c, r);
        d.ghost.paint(c);
        const done = d.landing.resolve;
        d.landing = null;
        done();
        return;
      }
    } else {
      const chipish = d.zone.type !== "space";
      const size = chipish ? GHOST_CHIP : cardSize(d.full);
      const g = chipish ? { gx: 0.5, gy: 0.5 } : d.grab;
      c.gx += (g.gx - c.gx) * k;
      c.gy += (g.gy - c.gy) * k;
      c.width += (size.width - c.width) * k;
      c.height += (size.height - c.height) * k;
      // The grab point stays under the pointer.
      c.left = d.px - c.gx * c.width;
      c.top = d.py - c.gy * c.height;
    }
    d.ghost.paint(c);
    raf = view.requestAnimationFrame(tick);
  };
  const run = () => {
    if (!raf) raf = view.requestAnimationFrame(tick);
  };
  const landTo = (rect: Box): Promise<void> =>
    new Promise((resolve) => {
      if (!drag) return resolve();
      drag.ghost.setCaption(null);
      if (!canvasMotionEnabled()) {
        Object.assign(drag.cur, rect);
        drag.ghost.paint(drag.cur);
        return resolve();
      }
      drag.landing = { rect, resolve };
      run();
    });

  // ── The Space preview ──
  const placeSeat = (b: Box | null) => {
    if (!drag) return;
    drag.seat.toggleAttribute("data-on", Boolean(b));
    if (!b) return;
    Object.assign(drag.seat.style, { transform: `translate3d(${b.left}px, ${b.top}px, 0)`, width: `${b.width}px`, height: `${b.height}px` });
  };
  const othersNow = (id: string) => visibleIds().filter((x) => x !== id).map((x) => paneEl(x)).filter((el): el is HTMLElement => Boolean(el)).map(rectOf);
  const preview = (index: number) => {
    const d = drag;
    if (!d) return;
    const res = previewSplit(live().nodes, frameId, d.id, index, d.kind === "chip");
    if (!res) return;
    d.index = index;
    d.order = res.order;
    d.split = res;
    const sizes = new Map([...res.boxes.keys()].map((id) => [id, flowSize(id)]));
    const moving = new Map([...res.boxes].filter(([id]) => id !== d.id));
    slidePanes(host, moving, sizes, SLIDE_MS, EASE);
    const others = visibleIds().filter((x) => x !== d.id);
    d.others = others.map((x) => res.boxes.get(x)).filter(Boolean).map((b) => toScreen(b!));
    const own = res.boxes.get(d.id);
    placeSeat(own ? toScreen(own) : null);
  };
  const unpreview = () => {
    const d = drag;
    if (!d) return;
    clearSlides({ ms: SLIDE_MS, easing: EASE });
    d.index = null;
    d.order = null;
    d.split = null;
    d.others = othersNow(d.id);
    placeSeat(d.kind === "pane" ? d.home : null);
  };

  const onZone = (z: DropZone & { el?: HTMLElement }) => {
    const d = drag;
    if (!d) return;
    const prev = d.zone;
    d.zone = { ...z };
    delete (d.zone as { el?: HTMLElement }).el;
    if (d.hot && d.hot !== z.el) d.hot.removeAttribute("data-drop-hot");
    d.hot = z.type === "frame" ? (z.el ?? null) : null;
    d.hot?.setAttribute("data-drop-hot", "true");
    const pillName = z.type === "frame" ? (z.el?.textContent ?? "").trim() || "that Space" : "";
    d.ghost.setCaption(
      z.type === "frame"
        ? `Move to ${pillName}`
        : z.type === "refused"
          ? "A board holds drawings only"
        : z.type === "bar" && d.kind === "pane"
          ? canMinimize() ? "Minimize" : "The last pane stays"
          : z.type === "space" && d.kind === "chip"
            ? "Restore here"
            : null,
    );
    // The seat always opens first in the row (left), where a new chip lands: the row never reshuffles under it.
    if (d.kind === "pane") canvasSpaceDragStore.set({ slotAt: z.type === "bar" && canMinimize() ? 0 : null });
    if (d.kind === "chip") d.chip?.toggleAttribute("data-drag-gone", z.type === "space");
    // A pane keeps the place it was moved to while it visits the Top Bar (the mockup); a chip gives its seat up.
    if (d.kind === "chip" && prev.type === "space" && z.type !== "space") unpreview();
  };

  // ── Press, move, release ──
  const begin = (p: Press) => {
    const el = p.el;
    const home = rectOf(el);
    const node = nodeOf(p.id);
    const colors = paneColors(p.kind === "pane" ? el : (paneEl(p.id) ?? el));
    let full = { width: home.width, height: home.height };
    if (p.kind === "chip") {
      const z = live().zoom();
      const s = flowSize(p.id);
      full = s.width > 0 ? { width: s.width * z, height: s.height * z } : { width: 640, height: 420 };
    }
    const ghost = createDragGhost(doc, full, home, colors.surface, node ? chipKind(node) : "terminal");
    const seat = doc.createElement("div");
    seat.className = "canvas-pane-drag-seat";
    seat.setAttribute("aria-hidden", "true");
    doc.body.appendChild(seat);
    const grab = p.kind === "pane" ? { gx: (p.x - home.left) / home.width, gy: (p.y - home.top) / home.height } : { gx: 0.5, gy: 0.12 };
    drag = {
      kind: p.kind, id: p.id, full, grab, cur: { ...home, gx: p.kind === "pane" ? grab.gx : 0.5, gy: p.kind === "pane" ? grab.gy : 0.5 },
      px: p.x, py: p.y, zone: p.kind === "pane" ? { type: "space" } : { type: "bar" }, ghost, seat, home,
      index: null, order: null, split: null, others: [], pictures: p.pictures, chip: p.kind === "chip" ? el : null, hot: null, landing: null, thaw: null, dropped: false,
    };
    if (p.kind === "pane") {
      // The real snapshot (started at the press, waited for above); a drawn stand-in only when it is late or missing.
      const pane = paneEl(p.id);
      const ready = p.ready;
      if (ready?.flying) ghost.setPicture(ready.flying, ready.headerFrac);
      else {
        if (pane && node) ghost.setPicture(drawPaneBitmap(panePicture(pane, paneLabel(node)), colors, { width: full.width, height: full.height, scale: 1 }), headerFracOf(pane, home));
        void p.pictures?.then((pics) => {
          if (drag?.id === p.id && pics.flying) drag.ghost.setPicture(pics.flying, pics.headerFrac);
        });
      }
      drag.others = othersNow(p.id);
      placeSeat(home);
      canvasSpaceDragStore.set({ lifted: p.id });
    } else {
      const face = spaceChipFaces.get(p.id);
      if (face?.image) ghost.setPicture(face.image, face.headerFrac ?? 0);
      el.setAttribute("data-drag-lifted", "true");
      // The release must not also click the chip (a click restores it the old way).
      const swallow = (e: Event) => {
        e.stopPropagation();
        e.preventDefault();
      };
      view.addEventListener("click", swallow, { capture: true, once: true });
      view.setTimeout(() => view.removeEventListener("click", swallow, { capture: true }), 400);
    }
    doc.body.setAttribute("data-space-pane-drag", p.kind);
    void freezeBrowsers(drag);
    last = 0;
    run();
  };

  const move = (x: number, y: number) => {
    const d = drag;
    if (!d || d.landing || d.dropped) return;
    d.px = x;
    d.py = y;
    const z = zoneAt(x, y);
    const zEl = z.type === "frame" ? z.el : undefined;
    if (z.type !== d.zone.type || (z.type === "frame" && zEl !== d.hot)) onZone(z);
    if (z.type === "space" && !(d.kind === "pane" && visibleIds().length < 2)) {
      const i = insertIndexAt({ x, y }, d.others);
      if (i !== d.index) preview(i);
    }
    run();
  };

  const finish = () => {
    const d = drag;
    if (!d) return;
    d.hot?.removeAttribute("data-drop-hot");
    d.chip?.removeAttribute("data-drag-lifted");
    d.chip?.removeAttribute("data-drag-gone");
    d.seat.remove();
    d.thaw?.();
    doc.body.removeAttribute("data-space-pane-drag");
    drag = null;
    canvasSpaceDragStore.reset();
    // The ghost stays two frames more: the pane or chip it landed on shows in the next commit.
    const ghost = d.ghost;
    view.requestAnimationFrame(() => view.requestAnimationFrame(() => ghost.remove()));
  };

  const landThenFinish = (rect: Box) => landTo(rect).then(() => finish());
  /** A drop handed to the minimize layer: if it never lands the ghost (the pane vanished), do not leave it up. */
  const finishLater = () => {
    const d = drag;
    view.setTimeout(() => {
      if (drag === d && d && !d.landing) finish();
    }, 1500);
  };

  const cancel = () => {
    const d = drag;
    if (!d || d.landing) return;
    d.dropped = true;
    clearSlides({ ms: SLIDE_MS, easing: EASE });
    canvasSpaceDragStore.set({ slotAt: null });
    d.chip?.removeAttribute("data-drag-gone");
    void landTo(d.kind === "pane" ? d.home : rectOf(d.chip ?? d.seat)).then(() => finish());
  };

  const drop = async () => {
    const d = drag;
    if (!d || d.landing || d.dropped) return;
    d.dropped = true;
    const z = d.zone;
    if (z.type === "frame") {
      if (d.index !== null) unpreview();
      // The pane leaves this Space: its seat closes now, not after the ghost reaches the pill.
      placeSeat(null);
      const pill = d.hot ? rectOf(d.hot) : d.home;
      d.ghost.fade(260);
      d.chip?.setAttribute("data-drag-gone", "true");
      await landTo({ left: pill.left + pill.width / 2 - 9, top: pill.top + pill.height / 2 - 5, width: 18, height: 10 });
      d.hot?.setAttribute("data-drop-landed", "true");
      const hot = d.hot;
      view.setTimeout(() => hot?.removeAttribute("data-drop-landed"), 520);
      canvasSpaceDragStore.requestMove(d.id, z.frameId);
      return finish();
    }
    if (d.kind === "pane") {
      const slotAt = canvasSpaceDragStore.get().slotAt;
      if (z.type === "bar" && slotAt !== null) {
        // The re-tile closes the gap at once: the seat goes with it, or its outline lingers over the new layout.
        placeSeat(null);
        const pics = (await d.pictures) ?? null;
        // The minimize closes the seat and un-lifts the pane in the commit its chip appears, then lands the ghost.
        const ok = canvasSpaceMinimizeStore.request(d.id, { shot: pics?.shot, page: pics?.page, at: slotAt, order: d.order ?? undefined, land: landThenFinish });
        // The re-tile's FLIP read the panes where the preview left them.
        clearSlides();
        if (!ok) return cancel();
        return finishLater();
      }
      if (z.type === "space" && d.split && d.order) {
        const target = d.split.boxes.get(d.id);
        canvasSpaceSplitStore.apply(frameId, d.split.split);
        // The re-tile's FLIP read the panes where the preview left them: dropping the preview now changes nothing.
        clearSlides();
        await landTo(target ? toScreen(target) : d.home);
        return finish();
      }
      return cancel();
    }
    // A chip.
    if (z.type === "space" && d.order) {
      const order = d.order;
      const ok = canvasSpaceMinimizeStore.requestRestore(d.id, { order, land: landThenFinish });
      clearSlides();
      if (!ok) return cancel();
      return finishLater();
    }
    return cancel();
  };

  // ── Listeners ──
  const onPointerDown = (e: PointerEvent) => {
    if (drag || e.button !== 0) return;
    const pane = headerTarget(e.target);
    if (pane) {
      const next: Press = { kind: "pane", id: pane.id, x: e.clientX, y: e.clientY, el: pane.el, pictures: null };
      next.pictures = takePictures(pane.id, pane.el).then((pics) => (next.ready = pics));
      press = next;
      return;
    }
    const chip = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-space-thumb]") : null;
    if (chip && !chip.closest("[data-overview]") && chip.dataset.spaceThumb) {
      press = { kind: "chip", id: chip.dataset.spaceThumb, x: e.clientX, y: e.clientY, el: chip, pictures: null };
    }
  };
  // React Flow starts its node drag on mousedown: a header in a Space belongs to this drag instead.
  const onMouseDown = (e: MouseEvent) => {
    if (e.button === 0 && headerTarget(e.target)) e.stopPropagation();
  };
  // Past the slop, a pane lifts once its picture is in (or PICTURE_WAIT_MS passed); the pointer is followed meanwhile.
  let lifting: { p: Press; x: number; y: number } | null = null;
  const onPointerMove = (e: PointerEvent) => {
    if (lifting) {
      lifting.x = e.clientX;
      lifting.y = e.clientY;
      return;
    }
    if (press && !drag && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP_PX) {
      const p = press;
      press = null;
      if (!p.pictures) begin(p);
      else {
        const pending = { p, x: e.clientX, y: e.clientY };
        lifting = pending;
        const waited = new Promise<void>((resolve) => view.setTimeout(resolve, PICTURE_WAIT_MS));
        void Promise.race([p.pictures.then(() => undefined, () => undefined), waited]).then(() => {
          if (lifting !== pending) return;
          lifting = null;
          begin(p);
          move(pending.x, pending.y);
        });
        return;
      }
    }
    if (drag) move(e.clientX, e.clientY);
  };
  const onPointerUp = () => {
    press = null;
    lifting = null;
    if (drag && !drag.landing && !drag.dropped) void drop();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !drag || drag.landing || drag.dropped) return;
    e.stopPropagation();
    e.preventDefault();
    cancel();
  };
  const onCancel = () => {
    press = null;
    lifting = null;
    cancel();
  };

  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("mousedown", onMouseDown, true);
  view.addEventListener("pointermove", onPointerMove);
  view.addEventListener("pointerup", onPointerUp);
  view.addEventListener("pointercancel", onCancel);
  view.addEventListener("keydown", onKey, true);
  return () => {
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("mousedown", onMouseDown, true);
    view.removeEventListener("pointermove", onPointerMove);
    view.removeEventListener("pointerup", onPointerUp);
    view.removeEventListener("pointercancel", onCancel);
    view.removeEventListener("keydown", onKey, true);
    if (raf) view.cancelAnimationFrame(raf);
    if (drag) {
      clearSlides();
      drag.landing?.resolve();
      finish();
    }
  };
}
