"use client";
import { canvasOverlayOpen } from "../services/canvas-open-overlay";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import type { Node, ReactFlowInstance } from "@xyflow/react";
import { ARRANGE_ANIM_MS } from "../services/canvas-arrange";
import { canvasActiveFrameStore, resolveActiveFrameId } from "../services/canvas-active-frame";
import { canvasFrameOverviewStore } from "../services/canvas-frame-overview-store";
import { isFrameNode } from "../services/canvas-frames";
import { CANVAS_MOTION, canvasEaseOutQuint, canvasMotionEnabled } from "../services/canvas-motion";
import { canvasSpaceFocusStore } from "../services/canvas-space-focus-store";
import { rememberSpaceFocus, rememberedSpaceFocus } from "../services/canvas-space-focus-memory";
import { escapeWasHandled } from "../services/canvas-escape-layer";
import { runCanvasViewportMotion } from "../services/viewport/canvas-viewport-motion";
import { viewportsMatch } from "../services/viewport/canvas-viewport-match";
import { useCanvasSpaceFocusHotkey } from "./useCanvasSpaceFocusHotkey";

interface Deps {
  flowInstance: ReactFlowInstance | null;
  canvasKey: string;
  nodesRef: RefObject<Node[]>;
  focusedNodeIdRef: RefObject<string | null>;
  /** False while the board loads or swaps canvases: its nodes are not this canvas's yet. */
  boardReady: boolean;
  /** The one "fly to a Frame" path (decision 35): tiles the members to fill the screen. */
  focusFrame: (frameId: string) => void;
}

const glideMs = () => (canvasMotionEnabled() ? Math.max(ARRANGE_ANIM_MS, CANVAS_MOTION.reframeMs) : 0);

/**
 * Something else owns Escape right now: a text field or terminal, the open Dock, a menu or a dialog.
 * Space Focus is the outermost layer, so it gives way to all of them.
 */
function escapeBelongsElsewhere(event: KeyboardEvent): boolean {
  // The target can be the window or the document itself, which have no tag and no `closest`.
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return true;
  // The terminal keeps its own Esc (TUI menus, vim); so does the code editor.
  if (target?.closest(".xterm, .monaco-editor")) return true;
  return canvasOverlayOpen('.canvas-dock, [role="menu"], [role="dialog"]');
}

/**
 * Space Focus (smart split): enter on request, follow Space switches, leave on Escape or when the
 * Overview opens, and give the board its camera back on the way out. Mounted by useCanvasFrameFocus
 * so CanvasPage does not grow.
 */
export function useCanvasSpaceFocus(deps: Deps): void {
  const depsRef = useRef(deps);
  useLayoutEffect(() => {
    depsRef.current = deps;
  });
  const { canvasKey } = deps;
  useCanvasSpaceFocusHotkey(depsRef);

  // Enter (or switch while focused): remember the board camera once, then fly with the Frame focus.
  useEffect(
    () =>
      canvasSpaceFocusStore.onRequest((frameId) => {
        const d = depsRef.current;
        const flow = d.flowInstance;
        if (!flow || !d.nodesRef.current.some((n) => n.id === frameId && isFrameNode(n))) return;
        const current = canvasSpaceFocusStore.get();
        const keep = current.frameId !== null && current.canvasKey === d.canvasKey;
        canvasFrameOverviewStore.close();
        canvasSpaceFocusStore.enter(d.canvasKey, frameId, keep ? current.returnViewport : flow.getViewport());
        rememberSpaceFocus(d.canvasKey, frameId);
        d.focusFrame(frameId);
      }),
    [],
  );

  // A chip, ⌥1-9 or the Dock that flies to another Space while focused keeps the focus on the new one.
  useEffect(
    () =>
      canvasActiveFrameStore.subscribe(() => {
        const s = canvasSpaceFocusStore.get();
        if (!s.frameId || s.canvasKey !== depsRef.current.canvasKey) return;
        const active = canvasActiveFrameStore.get(depsRef.current.canvasKey);
        if (!active) return;
        canvasSpaceFocusStore.follow(active);
        rememberSpaceFocus(depsRef.current.canvasKey, active);
      }),
    [],
  );

  // The Overview is the board's own "see everything": it replaces the focus and owns the camera.
  useEffect(
    () =>
      canvasFrameOverviewStore.subscribe(() => {
        if (!canvasFrameOverviewStore.get().active) return;
        // The remembered Space stays: the Overview is a look around, and the canvas reopens in that Space.
        canvasSpaceFocusStore.clear();
      }),
    [],
  );

  // Another canvas never inherits a focus; leaving the canvas drops it too.
  useEffect(() => {
    if (canvasSpaceFocusStore.get().canvasKey !== canvasKey) canvasSpaceFocusStore.clear();
    return () => canvasSpaceFocusStore.clear();
  }, [canvasKey]);

  // The one way out (Esc, the Top Bar "Board" button): clear, then glide back to the board camera.
  useEffect(
    () =>
      canvasSpaceFocusStore.onExit(() => {
        const back = canvasSpaceFocusStore.get().returnViewport;
        canvasSpaceFocusStore.clear();
        rememberSpaceFocus(depsRef.current.canvasKey, null);
        const flow = depsRef.current.flowInstance;
        if (!flow || !back) return;
        const duration = glideMs();
        if (viewportsMatch(flow.getViewport(), back)) return;
        void runCanvasViewportMotion({ currentZoom: flow.getViewport().zoom, targetZoom: back.zoom, durationMs: duration }, () =>
          flow.setViewport(back, { duration, ease: canvasEaseOutQuint, interpolate: "smooth" }),
        );
      }),
    [],
  );

  // Escape goes up one level, to the Overview. A focused node (hero + rail) is a deeper layer and goes first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !canvasSpaceFocusStore.isActive()) return;
      if (depsRef.current.focusedNodeIdRef.current || escapeWasHandled(event) || escapeBelongsElsewhere(event)) return;
      if (!canvasFrameOverviewStore.requestToggle()) canvasSpaceFocusStore.exit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The focused Space was deleted: nothing left to focus.
  useEffect(() => {
    const s = canvasSpaceFocusStore.get();
    if (!s.frameId || deps.nodesRef.current.some((n) => n.id === s.frameId)) return;
    canvasSpaceFocusStore.clear();
    rememberSpaceFocus(canvasKey, null);
  });

  // Opening the canvas opens a Space (two levels, Space and Overview): the one it was left in, else the
  // active one. Only right after a board load (loading -> ready), so a Frame-less canvas stays on its
  // plain board and a canvas already showing is never yanked into a Space.
  const reopenedFor = useRef<string | null>(null);
  const loadedRef = useRef(false);
  useEffect(() => {
    if (!deps.boardReady) {
      loadedRef.current = true;
      return;
    }
    if (!loadedRef.current || reopenedFor.current === canvasKey || !deps.flowInstance) return;
    loadedRef.current = false;
    reopenedFor.current = canvasKey;
    const nodes = deps.nodesRef.current;
    const saved = rememberedSpaceFocus(canvasKey);
    const target = saved && nodes.some((n) => n.id === saved && isFrameNode(n)) ? saved : resolveActiveFrameId(nodes, canvasActiveFrameStore.get(canvasKey));
    if (target && !canvasSpaceFocusStore.isActive() && !canvasFrameOverviewStore.get().active) canvasSpaceFocusStore.request(target);
  });
}
