"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReactFlow, useStore, type Node } from "@xyflow/react";
import { canvasMotionEnabled } from "../services/canvas-motion";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { useSpaceFocusSlot } from "../services/canvas-space-focus-slot";
import { canvasSpaceSplitStore, useSpaceSplitPaused } from "../services/canvas-space-split-store";
import { canvasSpaceMinimizeStore, spaceChipFaces, type ChipFace, type PaneDropOptions } from "../services/canvas-space-minimize-store";
import { canvasSpaceDragStore, useSpaceDragState } from "../services/canvas-space-drag-store";
import { outsideBoard } from "../services/canvas-board-rules";
import { useBoardEdgeVeil } from "../hooks/useBoardEdgeVeil";
import { useOverviewFromSpace } from "../services/canvas-frame-overview-store";
import { minimizeSplit, minimizedIn, paneLabel, restoreSplit, visibleIn } from "../services/canvas-space-minimize";
import { runGenieFade, type GenieRect } from "../services/canvas-genie";
import { chipContent, chipKind } from "../services/motion/chip-picture";
import { flyGhost } from "../services/space-pane-drag/ghost-flight";
import { drawPaneBitmap, paneColors, panePicture } from "../services/motion/pane-bitmap";
import { CanvasSpaceThumb } from "./CanvasSpaceThumb";
import { wakeVideoHost } from "../services/music/music-video-host";
import { headerFracOf, pageSnapshotOf, snapshotOf, withPage } from "../services/motion/pane-snapshot";

/**
 * Space Focus minimize: a pane's header button (CanvasNodeFocusAction), or a drag of its grip to the Top Bar
 * (CanvasSpacePaneDrag), sends it to a chip in the Top Bar Focus slot; clicking the chip, or dragging it down,
 * brings it back. Mounted with the other Focus layers
 * (CanvasFrameChromeMarker), alive while a Space is in Focus, and while the Overview opened from that Space is
 * up: there its minimized panes stay hidden and its chips stay in the bar, dimmed (the Overview card lists them,
 * FrameNode's SpaceMinimizedMark). Chips: mockups/canvas-minimize-chips.html. Motion, the same for a button, a
 * click and a drag: mockups/canvas-drag-to-topbar.html (one picture of the pane eases into the chip and back).
 *
 * The state is the Space's split (`minimized`, canvas-space-minimize.ts): a minimize or restore is ONE split
 * write through canvasSpaceSplitStore, which stores it on the Frame and re-tiles the rest (one undo step).
 * The pane itself never unmounts or moves; it is hidden in place with opacity + pointer-events (a rule this
 * layer writes), so its agent, PTY and terminal renderer slot keep running. A Browser Node parks its native
 * WebView while hidden (it reads the same store).
 *
 * The hand-off: a chip is hidden (`data-pending`, `--genie-chip`) while the pane's picture flies into it or out of
 * it, so only one of the two shows at a time; the chip pops a little when the picture lands in it.
 *
 * occlusion-exempt: the portal holds small chips inside the Top Bar, not a layer over the canvas. The flight
 * crosses the canvas for ~400 ms only; another pane's native WebView may draw over it then.
 */
export function CanvasSpaceMinimizeLayer() {
  const focusId = useSpaceFocusFrameId();
  const fromSpace = useOverviewFromSpace();
  const frameId = focusId ?? fromSpace;
  // One element for both levels (no key), so a Space ⇄ Overview step never unhides and re-hides the panes.
  return frameId ? <MinimizeLayer frameId={frameId} overview={!focusId} /> : null;
}

const escapeId = (id: string) => id.replace(/["\\]/g, "\\$&");
const rectOf = (el: Element): GenieRect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};
const twoFrames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
/** The frame the re-tile lands in (its FLIP reports it); with motion off, two frames for React to commit. */
const landedOrFrames = (motion: boolean) => (motion ? canvasSpaceSplitStore.landed() : twoFrames());
const toggle = (set: ReadonlySet<string>, id: string, on: boolean) => {
  const next = new Set(set);
  if (on) next.add(id);
  else next.delete(id);
  return next;
};

function MinimizeLayer({ frameId, overview }: { frameId: string; overview: boolean }) {
  const nodes = useStore((s) => s.nodes);
  const host = useStore((s) => s.domNode);
  const { getInternalNode, flowToScreenPosition, getZoom } = useReactFlow();
  const paused = useSpaceSplitPaused();
  const slot = useSpaceFocusSlot();
  const minimized = useMemo(() => minimizedIn(nodes, frameId), [nodes, frameId]);
  const visible = useMemo(() => visibleIn(nodes, frameId), [nodes, frameId]);
  // Restoring panes stay hidden until their picture lands; their chips stay in the bar until they have let go.
  const [veiled, setVeiled] = useState<ReadonlySet<string>>(new Set());
  // Chips a picture is flying into or out of: hidden until it lands.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(new Set<string>());
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const chipRects = useRef(new Map<string, GenieRect>());
  const chipOrder = useRef<string[]>([]);
  // Chips dropped into an open seat (a pane dragged to the Top Bar): the seat is already open, so no grow.
  const seated = useRef(new Set<string>());
  const drag = useSpaceDragState();

  // The pane being dragged (CanvasSpacePaneDrag) is hidden in place too: its ghost stands in for it.
  // On a Board, so is everything that is not on it (canvas-board-rules.ts).
  const outside = useMemo(() => (overview ? [] : outsideBoard(nodes, frameId)), [overview, nodes, frameId]);
  useBoardEdgeVeil(host, nodes, overview ? null : frameId);
  const hidden = useMemo(() => new Set([...minimized, ...veiled, ...outside, ...(drag.lifted ? [drag.lifted] : [])]), [minimized, veiled, outside, drag.lifted]);
  useLayoutEffect(() => {
    const minimizable = new Set(overview || paused || visible.length < 2 ? [] : visible.map((n) => n.id));
    canvasSpaceMinimizeStore.set({ minimizable, hidden });
  });
  useEffect(() => () => canvasSpaceMinimizeStore.reset(), []);

  const paneEl = useCallback(
    (id: string) => host?.querySelector<HTMLElement>(`.react-flow__node[data-id="${escapeId(id)}"]`) ?? null,
    [host],
  );
  /** Where a pane sits on screen once its re-tile settles (its final flow box, not the gliding wrapper). */
  const settledRect = useCallback(
    (id: string): GenieRect | null => {
      const internal = getInternalNode(id);
      if (!internal) return null;
      const p = flowToScreenPosition(internal.internals.positionAbsolute);
      const zoom = getZoom();
      const w = internal.width ?? internal.measured.width ?? 0;
      const h = internal.height ?? internal.measured.height ?? 0;
      return { left: p.x, top: p.y, width: w * zoom, height: h * zoom };
    },
    [getInternalNode, flowToScreenPosition, getZoom],
  );
  /** A picture of the pane at `rect` (its on-screen size), from what it shows now. */
  const drawPicture = useCallback(
    (id: string, rect: GenieRect): HTMLCanvasElement => {
      const node = nodesRef.current.find((n) => n.id === id);
      const label = node ? paneLabel(node) : "";
      const el = paneEl(id);
      const scale = el && el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
      const colors = el ? paneColors(el) : { surface: "#16151d", text: "#f7f2ea", tint: "#a3e635" };
      return drawPaneBitmap(el ? panePicture(el, label) : { label, lines: [] }, colors, { width: rect.width, height: rect.height, scale });
    },
    [paneEl],
  );
  /** What the chip shows, read from the pane now (it must still show its content: call before hiding it). */
  const readFace = useCallback(
    (id: string): ChipFace | null => {
      const node = nodesRef.current.find((n) => n.id === id);
      const el = paneEl(id);
      if (!node || !el) return null;
      return { content: chipContent(node, panePicture(el, paneLabel(node))), colors: paneColors(el) };
    },
    [paneEl],
  );
  /** The chip's face: the one kept at minimize, else one read now (a pane minimized before this mount). */
  const faceOf = useCallback(
    (id: string) => {
      const kept = spaceChipFaces.get(id);
      if (kept) return kept;
      const face = readFace(id);
      if (face) spaceChipFaces.set(id, face);
      return face;
    },
    [readFace],
  );
  const onChipSettled = useCallback((id: string, rect: GenieRect) => chipRects.current.set(id, rect), []);
  const chipEl = useCallback((id: string) => host?.ownerDocument.querySelector<HTMLElement>(`[data-space-thumb="${escapeId(id)}"]`) ?? null, [host]);
  /** The pane's picture eases between `from` and `to` (services/space-pane-drag/ghost-flight.ts), like a drag drop. */
  const fly = useCallback(
    (id: string, from: GenieRect, to: GenieRect, full: GenieRect, picture: CanvasImageSource | null, headerFrac: number) => {
      const node = nodesRef.current.find((n) => n.id === id);
      const el = paneEl(id);
      const surface = el ? paneColors(el).surface : "#16151d";
      return flyGhost({ doc: host?.ownerDocument ?? document, from, to, full, picture, headerFrac, surface, kind: node ? chipKind(node) : "terminal" });
    },
    [host, paneEl],
  );

  const minimize = useCallback(
    async (id: string, drop?: PaneDropOptions) => {
      const base = minimizeSplit(nodesRef.current, frameId, id);
      // A drag that moved the pane before taking it to the Top Bar keeps the order it showed.
      const split = base && drop?.order ? { ...base, order: drop.order } : base;
      const source = paneEl(id);
      if (!split || busy.current.has(id)) return;
      busy.current.add(id);
      try {
        // Read before the write: once applied, the pane is hidden and the rest re-tile.
        const S = source ? rectOf(source) : null;
        const node = nodesRef.current.find((n) => n.id === id);
        // A drop brings its own pictures (taken before the lift) and must not wait: the seat closes in this commit.
        const [shot, page] = drop ? [drop.shot ?? null, drop.page ?? null] : S ? await Promise.all([snapshotOf(S), pageSnapshotOf(node)]) : [null, null];
        const picture = S ? drawPicture(id, S) : null;
        const face = readFace(id);
        // A browser chip shows its page; any other chip the pane below its header.
        const image = page ?? shot;
        if (face) spaceChipFaces.set(id, image && source && S ? { ...face, image, headerFrac: page ? 0 : headerFracOf(source, S) } : face);
        const flyingShot = shot && page && source && S ? withPage(shot, page, source, S) : shot;
        const motion = canvasMotionEnabled();
        if (motion || drop) setPending((p) => toggle(p, id, true));
        if (drop) {
          // The chip takes the open seat's place in the row, in the same commit the seat closes.
          const order = chipOrder.current.filter((x) => x !== id);
          order.splice(Math.min(drop.at ?? order.length, order.length), 0, id);
          chipOrder.current = order;
          seated.current.add(id);
          canvasSpaceDragStore.set({ slotAt: null, lifted: null });
          if (!canvasSpaceSplitStore.apply(frameId, split)) return;
          await landedOrFrames(motion);
          if (!chipRects.current.has(id)) await twoFrames();
          const T = chipRects.current.get(id);
          if (T) await drop.land(T);
          return;
        }
        const fade = !motion && host && S && picture ? runGenieFade({ host, S, bitmap: picture, to: 0 }) : null;
        if (!canvasSpaceSplitStore.apply(frameId, split)) return;
        if (fade) return void (await fade);
        // Same frame as the re-tile's FLIP, so the pane leaves while the others make room.
        await landedOrFrames(motion);
        if (!chipRects.current.has(id)) await twoFrames(); // the chip mounts a commit later than the panes
        const T = chipRects.current.get(id);
        const flying = flyingShot ?? picture;
        if (motion && S && T) await fly(id, S, T, S, flying, source && !page ? headerFracOf(source, S) : 0);
      } finally {
        busy.current.delete(id);
        chipEl(id)?.style.removeProperty("--genie-chip");
        setPending((p) => toggle(p, id, false));
      }
    },
    [frameId, host, paneEl, drawPicture, readFace, chipEl, fly],
  );

  const restore = useCallback(
    async (id: string, chip: HTMLElement | null, drop?: PaneDropOptions) => {
      const split = restoreSplit(nodesRef.current, frameId, id, drop?.order);
      if (!split || busy.current.has(id)) return;
      busy.current.add(id);
      // The chip shows fully until the flight takes it over: with no value, `data-pending` hides it for the
      // frames before the first flight frame (a one-frame blink: shown, hidden, shown, fading).
      chip?.style.setProperty("--genie-chip", "1");
      setVeiled((v) => toggle(v, id, true));
      const motion = canvasMotionEnabled();
      if (motion) setPending((p) => toggle(p, id, true));
      try {
        const T = chip ? rectOf(chip) : null;
        if (!canvasSpaceSplitStore.apply(frameId, split)) return;
        // The chip's slot closes while the pane flies out (the bar gives the room back). A dragged chip closed already.
        if (motion && !drop && chip && typeof chip.animate === "function") {
          chip.animate([{ width: `${chip.offsetWidth}px` }, { width: "0px", marginRight: "-0.75rem" }], {
            duration: 230,
            easing: "cubic-bezier(.16,1,.3,1)",
            fill: "forwards",
          });
        }
        await landedOrFrames(motion);
        const S = settledRect(id);
        if (drop && S && S.width > 0) return void (await drop.land(S));
        if (!host || !S || S.width <= 0) return;
        const picture = drawPicture(id, S);
        if (!motion) await runGenieFade({ host, S, bitmap: picture, to: 1 });
        else if (T) {
          // The picture takes the chip's place at once: the chip hides, the picture grows out of it.
          chip?.style.setProperty("--genie-chip", "0");
          const face = spaceChipFaces.get(id);
          await fly(id, T, S, S, face?.image ?? picture, face?.image ? (face.headerFrac ?? 0) : 0);
        }
      } finally {
        busy.current.delete(id);
        seated.current.delete(id);
        spaceChipFaces.delete(id);
        chipRects.current.delete(id);
        setVeiled((v) => toggle(v, id, false));
        setPending((p) => toggle(p, id, false));
      }
    },
    [frameId, host, settledRect, drawPicture, fly],
  );

  // Hidden in place by an attribute on each pane's wrapper (canvas-space-split.css), not by a <style> rule:
  // rewriting a stylesheet restyles the whole document, and it did so in the very frame a minimize starts
  // and a restore ends. Re-applied after every render, since React Flow can remount a wrapper.
  useLayoutEffect(() => {
    const root: ParentNode = host ?? document;
    let changed = false;
    for (const el of root.querySelectorAll<HTMLElement>(".react-flow__node[data-space-hidden]")) {
      if (!hidden.has(el.dataset.id ?? "")) {
        el.removeAttribute("data-space-hidden");
        changed = true;
      }
    }
    for (const id of hidden) {
      const el = root.querySelector(`.react-flow__node[data-id="${escapeId(id)}"]`);
      if (el && !el.hasAttribute("data-space-hidden")) {
        el.setAttribute("data-space-hidden", "true");
        changed = true;
      }
    }
    // The music video floats on <body> over its slot, so opacity on the pane does not reach it: the host skips
    // a slot under [data-space-hidden], and needs a nudge to re-check now rather than on its next safety pass.
    if (changed) wakeVideoHost();
  });
  useEffect(
    () => () => {
      for (const el of (host ?? document).querySelectorAll(".react-flow__node[data-space-hidden]")) el.removeAttribute("data-space-hidden");
    },
    [host],
  );

  useEffect(() => canvasSpaceMinimizeStore.onRequest((id, drop) => void minimize(id, drop)), [minimize]);
  // A mini chip on the Overview card: the Overview has closed back into this Space, the chip is in the bar.
  useEffect(
    () =>
      overview
        ? undefined
        : canvasSpaceMinimizeStore.onRestoreRequest((id, drop) => void restore(id, chipEl(id), drop)),
    [overview, restore, chipEl],
  );

  const byId = new Map(nodes.map((n) => [n.id, n]));
  // A restoring chip stays in the bar, IN ITS PLACE, while it lets go of its pane (its split already lists it as
  // visible). Appending it after the others made it jump to the end of the row the frame a restore began.
  const shown = new Set([...minimized, ...veiled]);
  // A new chip comes in FIRST (left), the newest leftmost, whether by the button or a drag.
  const newcomers = minimized.filter((id) => !chipOrder.current.includes(id)).reverse();
  const chipIds = [...newcomers, ...chipOrder.current.filter((id) => shown.has(id))];
  chipOrder.current = chipIds;
  const thumbs = chipIds.map((id) => byId.get(id)).filter((n): n is Node => Boolean(n));
  // A pane dragged over the Top Bar: an empty seat opens where it would drop (mockups/canvas-drag-to-topbar.html).
  const slotAt = overview ? null : drag.slotAt;
  const row = thumbs.map((n) => (
    <CanvasSpaceThumb
      key={n.id}
      node={n}
      pending={pending.has(n.id) || veiled.has(n.id)}
      grow={!seated.current.has(n.id)}
      faceOf={faceOf}
      onSettled={onChipSettled}
      onRestore={restore}
    />
  ));
  if (slotAt !== null) row.splice(Math.min(slotAt, row.length), 0, <span key="drop-seat" className="canvas-space-thumb-seat" aria-hidden="true" />);
  return (
    <>
      {slot && row.length > 0
        ? createPortal(
            <div className="canvas-space-thumbs" role="group" aria-label="Minimized panes" data-overview={overview ? "true" : undefined}>
              {row}
            </div>,
            slot,
          )
        : null}
    </>
  );
}
