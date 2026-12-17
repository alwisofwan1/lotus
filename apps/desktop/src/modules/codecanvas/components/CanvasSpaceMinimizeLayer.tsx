"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useReactFlow, useStore, type Node } from "@xyflow/react";
import { canvasMotionEnabled } from "../services/canvas-motion";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { useSpaceFocusSlot } from "../services/canvas-space-focus-slot";
import { canvasSpaceSplitStore, useSpaceSplitPaused } from "../services/canvas-space-split-store";
import { canvasSpaceMinimizeStore } from "../services/canvas-space-minimize-store";
import { minimizeSplit, minimizedIn, paneLabel, restoreSplit, visibleIn } from "../services/canvas-space-minimize";
import { runGenie, runGenieFade, type GenieRect } from "../services/canvas-genie";
import { genieChipAlpha } from "../services/motion/genie-warp";
import { drawPaneBitmap, paneColors, panePicture } from "../services/motion/pane-bitmap";
import { CanvasSpaceThumb } from "./CanvasSpaceThumb";

/**
 * Space Focus minimize: a pane's header button (CanvasNodeFocusAction) sends it to a chip in the Top Bar Focus
 * slot with a Genie; clicking the chip brings it back. Mounted with the other Focus layers
 * (CanvasFrameChromeMarker), alive only while a Space is in Focus. Approved motion: mockups/space-flip-stage.html.
 *
 * The state is the Space's split (`minimized`, canvas-space-minimize.ts): a minimize or restore is ONE split
 * write through canvasSpaceSplitStore, which stores it on the Frame and re-tiles the rest (one undo step).
 * The pane itself never unmounts or moves; it is hidden in place with opacity + pointer-events (a rule this
 * layer writes), so its agent, PTY and terminal renderer slot keep running. A Browser Node parks its native
 * WebView while hidden (it reads the same store).
 *
 * The hand-off: a chip shows its picture with `--genie-chip` opacity while a Genie is flying, so the pane picture
 * fades into the chip (minimize) and the chip lets go first (restore), instead of either one popping.
 *
 * occlusion-exempt: the portal holds small chips inside the Top Bar, not a layer over the canvas. The Genie
 * crosses the canvas for ~520 ms only; another pane's native WebView may draw over it then.
 */
export function CanvasSpaceMinimizeLayer() {
  const frameId = useSpaceFocusFrameId();
  return frameId ? <MinimizeLayer frameId={frameId} /> : null;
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

function MinimizeLayer({ frameId }: { frameId: string }) {
  const nodes = useStore((s) => s.nodes);
  const host = useStore((s) => s.domNode);
  const { getInternalNode, flowToScreenPosition, getZoom } = useReactFlow();
  const paused = useSpaceSplitPaused();
  const slot = useSpaceFocusSlot();
  const minimized = useMemo(() => minimizedIn(nodes, frameId), [nodes, frameId]);
  const visible = useMemo(() => visibleIn(nodes, frameId), [nodes, frameId]);
  // Restoring panes stay hidden until their Genie lands; their chips stay in the bar until they have let go.
  const [veiled, setVeiled] = useState<ReadonlySet<string>>(new Set());
  // Chips a Genie is flying into or out of: their opacity follows the run.
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(new Set<string>());
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const pictures = useRef(new Map<string, HTMLCanvasElement>());
  const chipRects = useRef(new Map<string, GenieRect>());

  const hidden = useMemo(() => new Set([...minimized, ...veiled]), [minimized, veiled]);
  useLayoutEffect(() => {
    const minimizable = new Set(paused || visible.length < 2 ? [] : visible.map((n) => n.id));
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
  /** The chip's picture: the one taken at minimize, else one drawn now (a pane minimized before this mount). */
  const pictureOf = useCallback(
    (id: string) => {
      const cached = pictures.current.get(id);
      if (cached) return cached;
      const r = settledRect(id);
      if (!r || r.width <= 0) return null;
      const pic = drawPicture(id, r);
      pictures.current.set(id, pic);
      return pic;
    },
    [settledRect, drawPicture],
  );
  const onChipSettled = useCallback((id: string, rect: GenieRect) => chipRects.current.set(id, rect), []);
  const chipEl = useCallback((id: string) => host?.ownerDocument.querySelector<HTMLElement>(`[data-space-thumb="${escapeId(id)}"]`) ?? null, [host]);
  const followChip = useCallback(
    (id: string) => (p: number) => chipEl(id)?.style.setProperty("--genie-chip", genieChipAlpha(p).toFixed(3)),
    [chipEl],
  );

  const minimize = useCallback(
    async (id: string) => {
      const split = minimizeSplit(nodesRef.current, frameId, id);
      const source = paneEl(id);
      if (!split || busy.current.has(id)) return;
      busy.current.add(id);
      try {
        // Read before the write: once applied, the pane is hidden and the rest re-tile.
        const S = source ? rectOf(source) : null;
        const picture = S ? drawPicture(id, S) : null;
        if (picture) pictures.current.set(id, picture);
        const motion = canvasMotionEnabled();
        if (motion) setPending((p) => toggle(p, id, true));
        const fade = !motion && host && S && picture ? runGenieFade({ host, S, bitmap: picture, to: 0 }) : null;
        if (!canvasSpaceSplitStore.apply(frameId, split)) return;
        if (fade) return void (await fade);
        // Same frame as the re-tile's FLIP, so the pane leaves while the others make room.
        await landedOrFrames(motion);
        if (!chipRects.current.has(id)) await twoFrames(); // the chip mounts a commit later than the panes
        const T = chipRects.current.get(id);
        if (motion && host && S && T && picture) await runGenie({ host, S, T, bitmap: picture, direction: "into", onProgress: followChip(id) });
      } finally {
        busy.current.delete(id);
        chipEl(id)?.style.removeProperty("--genie-chip");
        setPending((p) => toggle(p, id, false));
      }
    },
    [frameId, host, paneEl, drawPicture, chipEl, followChip],
  );

  const restore = useCallback(
    async (id: string, chip: HTMLElement | null) => {
      const split = restoreSplit(nodesRef.current, frameId, id);
      if (!split || busy.current.has(id)) return;
      busy.current.add(id);
      setVeiled((v) => toggle(v, id, true));
      const motion = canvasMotionEnabled();
      if (motion) setPending((p) => toggle(p, id, true));
      try {
        const T = chip ? rectOf(chip) : null;
        if (!canvasSpaceSplitStore.apply(frameId, split)) return;
        await landedOrFrames(motion);
        const S = settledRect(id);
        if (!host || !S || S.width <= 0) return;
        const picture = drawPicture(id, S);
        if (!motion) await runGenieFade({ host, S, bitmap: picture, to: 1 });
        else if (T) await runGenie({ host, S, T, bitmap: picture, direction: "out", onProgress: followChip(id) });
      } finally {
        busy.current.delete(id);
        pictures.current.delete(id);
        chipRects.current.delete(id);
        setVeiled((v) => toggle(v, id, false));
        setPending((p) => toggle(p, id, false));
      }
    },
    [frameId, host, settledRect, drawPicture, followChip],
  );

  // Hidden in place by an attribute on each pane's wrapper (canvas-space-split.css), not by a <style> rule:
  // rewriting a stylesheet restyles the whole document, and it did so in the very frame a minimize starts
  // and a restore ends. Re-applied after every render, since React Flow can remount a wrapper.
  useLayoutEffect(() => {
    const root: ParentNode = host ?? document;
    for (const el of root.querySelectorAll<HTMLElement>(".react-flow__node[data-space-hidden]")) {
      if (!hidden.has(el.dataset.id ?? "")) el.removeAttribute("data-space-hidden");
    }
    for (const id of hidden) {
      const el = root.querySelector(`.react-flow__node[data-id="${escapeId(id)}"]`);
      if (el && !el.hasAttribute("data-space-hidden")) el.setAttribute("data-space-hidden", "true");
    }
  });
  useEffect(
    () => () => {
      for (const el of (host ?? document).querySelectorAll(".react-flow__node[data-space-hidden]")) el.removeAttribute("data-space-hidden");
    },
    [host],
  );

  useEffect(() => canvasSpaceMinimizeStore.onRequest((id) => void minimize(id)), [minimize]);

  const byId = new Map(nodes.map((n) => [n.id, n]));
  // A restoring chip stays in the bar while it lets go of its pane (its split already lists it as visible).
  const chipIds = [...minimized, ...[...veiled].filter((id) => !minimized.includes(id))];
  const thumbs = chipIds.map((id) => byId.get(id)).filter((n): n is Node => Boolean(n));
  return (
    <>
      {slot && thumbs.length > 0
        ? createPortal(
            <div className="canvas-space-thumbs" role="group" aria-label="Minimized panes">
              {thumbs.map((n) => (
                <CanvasSpaceThumb
                  key={n.id}
                  node={n}
                  pending={pending.has(n.id) || veiled.has(n.id)}
                  pictureOf={pictureOf}
                  onSettled={onChipSettled}
                  onRestore={restore}
                />
              ))}
            </div>,
            slot,
          )
        : null}
    </>
  );
}
