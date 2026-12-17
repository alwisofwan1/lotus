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
import { cloneForGenie, runGenie, runGenieFade, type GenieRect } from "../services/canvas-genie";

/**
 * Space Focus minimize: a pane's header button (CanvasNodeFocusAction) sends it to a thumbnail in the Top Bar
 * Focus slot with a Genie; clicking the thumbnail brings it back. Mounted with the other Focus layers
 * (CanvasFrameChromeMarker), alive only while a Space is in Focus.
 *
 * The state is the Space's split (`minimized`, canvas-space-minimize.ts): a minimize or restore is ONE split
 * write through canvasSpaceSplitStore, which stores it on the Frame and re-tiles the rest (one undo step).
 * The pane itself never unmounts or moves; it is hidden in place with opacity + pointer-events (a rule this
 * layer writes), so its agent, PTY and terminal renderer slot keep running. A Browser Node parks its native
 * WebView while hidden (it reads the same store).
 *
 * occlusion-exempt: the portal holds small thumbnails inside the Top Bar, not a layer over the canvas. The
 * Genie strips cross the canvas for 650 ms only; another pane's native WebView may draw over them then.
 */
export function CanvasSpaceMinimizeLayer() {
  const frameId = useSpaceFocusFrameId();
  return frameId ? <MinimizeLayer frameId={frameId} /> : null;
}

/** The thumbnail's width; the preview inside is the pane scaled to it. */
const THUMB_W = 74;

/** Static previews taken at minimize time, per pane. A pane minimized in an earlier session shows its name. */
const previews = new Map<string, HTMLElement>();

const escapeId = (id: string) => id.replace(/["\\]/g, "\\$&");
const rectOf = (el: Element): GenieRect => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};
const twoFrames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function MinimizeLayer({ frameId }: { frameId: string }) {
  const nodes = useStore((s) => s.nodes);
  const host = useStore((s) => s.domNode);
  const { getInternalNode, flowToScreenPosition, getZoom } = useReactFlow();
  const paused = useSpaceSplitPaused();
  const slot = useSpaceFocusSlot();
  const minimized = useMemo(() => minimizedIn(nodes, frameId), [nodes, frameId]);
  const visible = useMemo(() => visibleIn(nodes, frameId), [nodes, frameId]);
  // Restoring panes stay hidden until their Genie lands; minimizing thumbnails stay invisible until it arrives.
  const [veiled, setVeiled] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(new Set<string>());
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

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
  const toggle = (set: ReadonlySet<string>, id: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };

  const minimize = useCallback(
    async (id: string) => {
      const split = minimizeSplit(nodesRef.current, frameId, id);
      const source = paneEl(id);
      if (!split || busy.current.has(id)) return;
      busy.current.add(id);
      try {
        const S = source ? rectOf(source) : null;
        if (source && S && S.width > 0) {
          const preview = cloneForGenie(source, S);
          preview.style.transform = `scale(${THUMB_W / S.width})`;
          preview.style.transformOrigin = "0 0";
          previews.set(id, preview);
        }
        const motion = canvasMotionEnabled();
        if (motion) setPending((p) => toggle(p, id, true));
        // The clone is taken before the write: once applied, the pane is hidden and the rest re-tile.
        const fade = !motion && host && source && S ? runGenieFade({ host, source, S, to: 0 }) : null;
        if (!canvasSpaceSplitStore.apply(frameId, split)) return;
        if (fade) return void (await fade);
        await twoFrames();
        const thumb = host?.ownerDocument.querySelector(`[data-space-thumb="${escapeId(id)}"]`);
        if (motion && host && source && S && thumb) await runGenie({ host, source, S, T: rectOf(thumb), from: 0, to: 1 });
      } finally {
        busy.current.delete(id);
        setPending((p) => toggle(p, id, false));
      }
    },
    [frameId, host, paneEl],
  );

  const restore = useCallback(
    async (id: string, thumb: HTMLElement | null) => {
      const split = restoreSplit(nodesRef.current, frameId, id);
      if (!split || busy.current.has(id)) return;
      busy.current.add(id);
      setVeiled((v) => toggle(v, id, true));
      try {
        const T = thumb ? rectOf(thumb) : null;
        if (!canvasSpaceSplitStore.apply(frameId, split)) return;
        await twoFrames();
        const source = paneEl(id);
        const S = settledRect(id);
        if (!host || !source || !S || S.width <= 0) return;
        if (!canvasMotionEnabled()) await runGenieFade({ host, source, S, to: 1 });
        else if (T) await runGenie({ host, source, S, T, from: 1, to: 0 });
      } finally {
        previews.delete(id);
        busy.current.delete(id);
        setVeiled((v) => toggle(v, id, false));
      }
    },
    [frameId, host, paneEl, settledRect],
  );

  useEffect(() => canvasSpaceMinimizeStore.onRequest((id) => void minimize(id)), [minimize]);

  const hideRule = [...hidden]
    .map((id) => `.react-flow__node[data-id="${escapeId(id)}"]`)
    .join(",\n");
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const thumbs = minimized.map((id) => byId.get(id)).filter((n): n is Node => Boolean(n));
  return (
    <>
      {hideRule ? (
        <style data-space-minimize-rule>{`${hideRule} { opacity: 0 !important; pointer-events: none !important; }`}</style>
      ) : null}
      {slot && thumbs.length > 0
        ? createPortal(
            <div className="canvas-space-thumbs" role="group" aria-label="Minimized panes">
              {thumbs.map((n) => (
                <SpaceThumb key={n.id} node={n} pending={pending.has(n.id)} leaving={veiled.has(n.id)} onRestore={restore} />
              ))}
            </div>,
            slot,
          )
        : null}
    </>
  );
}

function SpaceThumb({
  node,
  pending,
  leaving,
  onRestore,
}: {
  node: Node;
  pending: boolean;
  leaving: boolean;
  onRestore: (id: string, el: HTMLElement | null) => void;
}) {
  const label = paneLabel(node);
  const attachPreview = useCallback(
    (el: HTMLDivElement | null) => {
      const preview = previews.get(node.id);
      if (el && preview && preview.parentElement !== el) el.replaceChildren(preview);
    },
    [node.id],
  );
  return (
    <button
      type="button"
      className="canvas-space-thumb"
      data-space-thumb={node.id}
      data-kind={node.type}
      data-pending={pending || leaving ? "true" : undefined}
      aria-label={`Restore ${label}`}
      title={label}
      onClick={(e) => onRestore(node.id, e.currentTarget)}
    >
      <div className="canvas-space-thumb-preview" ref={attachPreview} aria-hidden>
        {previews.has(node.id) ? null : <span className="canvas-space-thumb-name">{label}</span>}
      </div>
    </button>
  );
}
