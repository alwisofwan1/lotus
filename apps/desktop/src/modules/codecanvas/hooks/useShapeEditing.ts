"use client";
import { useCallback, useEffect, useRef } from "react";
import type { Edge, Node, NodeChange, ReactFlowInstance } from "@xyflow/react";
import { frameMembers } from "../services/canvas-frames";
import { isEditableCanvasKeyTarget } from "../services/canvas-keyboard-guard";
import { placeShapes, takeShapes, wordsOf, type ShapeCopy } from "../services/canvas-shape-copy";
import { DUPLICATE_OFFSET } from "../services/canvas-duplicate";
import { canvasSnapStore } from "../services/canvas-snap-store";
import { jumpLabelsStore } from "../services/jump-labels-store";

interface Deps {
  nodes: Node[];
  edges: Edge[];
  /** The Board in Focus. The keys work only there; Duplicate works on any shape. */
  boardId: string | null;
  flowInstance: ReactFlowInstance<Node, Edge> | null;
  addShapeNodes: (shapes: Node[]) => void;
  appendDispatch: (nodes: Node[], edges: Edge[]) => void;
  setSelectedNodes: (ids: Set<string>) => void;
  onNodesChange: (changes: NodeChange<Node>[]) => void;
  removeNode: (id: string) => unknown;
  reorder: (ids: string[], direction: "front" | "back") => void;
}

const NUDGE: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const NUDGE_FAR = 10;
const PASTE_EVENT_WAIT_MS = 80;

const selectedShapesOf = (nodes: readonly Node[]) => nodes.filter((n) => n.type === "shape" && n.selected);

/** Words the user marked in the agent's panel: ⌘C is for those then, not for the shapes. */
function wordsMarkedInPanel(): boolean {
  const marked = window.getSelection();
  return Boolean(marked && !marked.isCollapsed && marked.anchorNode?.parentElement?.closest(".board-agent"));
}

/**
 * The editing keys people know from any drawing app, on the Board in Focus: select all (⌘A), copy, cut and paste
 * (⌘C ⌘X ⌘V), duplicate (⌘D), arrows to move (⇧ for ten), and [ ] for back and front.
 */
export function useShapeEditing(deps: Deps): { duplicateSelected: () => void } {
  const latest = useRef(deps);
  useEffect(() => { latest.current = deps; });
  // `words` is what the copy put on the system clipboard: when that is still there, ⌘V means these shapes.
  const clip = useRef<{ copy: ShapeCopy; from: string; words: string; pastes: number } | null>(null);

  const add = useCallback((made: ShapeCopy) => {
    const d = latest.current;
    d.addShapeNodes(made.nodes);
    if (made.edges.length > 0) d.appendDispatch([], made.edges);
    d.setSelectedNodes(new Set(made.nodes.map((n) => n.id)));
  }, []);

  const duplicateSelected = useCallback(() => {
    const { nodes, edges } = latest.current;
    const copy = takeShapes(nodes, edges, new Set(selectedShapesOf(nodes).map((n) => n.id)));
    if (copy.nodes.length > 0) add(placeShapes(copy, { newId: () => crypto.randomUUID(), offset: DUPLICATE_OFFSET }));
  }, [add]);

  const { boardId } = deps;
  useEffect(() => {
    if (!boardId) return;
    let pasteWait: ReturnType<typeof setTimeout> | undefined;
    const pasteHeld = () => {
      const held = clip.current;
      if (!held) return;
      held.pastes += 1;
      const flow = latest.current.flowInstance;
      const away = held.from !== boardId && flow ? { centre: flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) } : {};
      add(placeShapes(held.copy, { newId: () => crypto.randomUUID(), offset: DUPLICATE_OFFSET * held.pastes, boardId, ...away }));
    };
    const copySelected = (): string[] => {
      const { nodes, edges } = latest.current;
      const ids = selectedShapesOf(nodes).map((n) => n.id);
      if (ids.length === 0) return ids;
      const copy = takeShapes(nodes, edges, new Set(ids));
      clip.current = { copy, from: boardId, words: wordsOf(copy), pastes: 0 };
      navigator.clipboard?.writeText(clip.current.words).catch(() => { if (clip.current) clip.current.words = ""; });
      return ids;
    };
    const onKey = (event: KeyboardEvent) => {
      if (isEditableCanvasKeyTarget(event.target) || jumpLabelsStore.snapshot() !== null || event.altKey) return;
      const d = latest.current;
      const ids = selectedShapesOf(d.nodes).map((n) => n.id);
      const key = event.key.toLowerCase();
      const run = (): boolean => {
        if (event.metaKey || event.ctrlKey) {
          if (event.shiftKey) return false;
          if (key === "a") { d.setSelectedNodes(new Set(frameMembers(d.nodes, boardId).map((n) => n.id))); return true; }
          if (key === "v") {
            // A web view may send no paste event when no text field has the keyboard: then the key itself counts.
            clearTimeout(pasteWait);
            pasteWait = setTimeout(pasteHeld, PASTE_EVENT_WAIT_MS);
            return false;
          }
          if (ids.length === 0) return false;
          if (key === "d") { duplicateSelected(); return true; }
          if ((key === "c" || key === "x") && wordsMarkedInPanel()) return false;
          if (key === "c") return copySelected().length > 0;
          if (key === "x") { copySelected().forEach((id) => d.removeNode(id)); return true; }
          return false;
        }
        if (ids.length === 0) return false;
        if (key === "[" || key === "]") { d.reorder(ids, key === "[" ? "back" : "front"); return true; }
        const by = NUDGE[event.key];
        // Compare lies over the selected page: there an arrow moves a line or a mark, never the design.
        if (!by || document.querySelector("[data-own-arrows]")) return false;
        const far = event.shiftKey ? NUDGE_FAR : 1;
        // An arrow is an exact step: alignment snapping would pull a small one straight back.
        const { bypass } = canvasSnapStore.config;
        canvasSnapStore.config.bypass = true;
        d.onNodesChange(selectedShapesOf(d.nodes).map((n) => ({ id: n.id, type: "position", position: { x: n.position.x + by[0] * far, y: n.position.y + by[1] * far } })));
        canvasSnapStore.config.bypass = bypass;
        return true;
      };
      if (!run()) return;
      event.preventDefault();
      // React Flow moves a node on arrows too, when the node itself holds the keyboard.
      event.stopPropagation();
    };
    // The menu's Copy and Cut, and a web view that copies the page's own text next to our key.
    const onCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData || isEditableCanvasKeyTarget(event.target) || wordsMarkedInPanel()) return;
      const ids = copySelected();
      if (ids.length === 0 || !clip.current) return;
      event.clipboardData.setData("text/plain", clip.current.words || wordsOf(clip.current.copy));
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "cut") ids.forEach((id) => latest.current.removeNode(id));
    };
    const onPaste = (event: ClipboardEvent) => {
      clearTimeout(pasteWait);
      const held = clip.current;
      const data = event.clipboardData;
      if (!held || !data || data.files.length > 0 || isEditableCanvasKeyTarget(event.target)) return;
      if (held.words && data.getData("text/plain") !== held.words) return; // something else was copied since
      event.preventDefault();
      event.stopPropagation();
      pasteHeld();
    };
    // Capture: before React Flow's own arrows, and before the paste that looks for a window to paste into.
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("copy", onCopy, true);
    window.addEventListener("cut", onCopy, true);
    window.addEventListener("paste", onPaste, true);
    return () => {
      clearTimeout(pasteWait);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("copy", onCopy, true);
      window.removeEventListener("cut", onCopy, true);
      window.removeEventListener("paste", onPaste, true);
    };
  }, [boardId, add, duplicateSelected]);

  return { duplicateSelected };
}
