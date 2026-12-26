"use client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Node } from "@xyflow/react";
import type { CanvasShapeNodeData } from "../types/canvas";
import { markEscapeHandled } from "../services/canvas-escape-layer";
import { isEditableCanvasKeyTarget } from "../services/canvas-keyboard-guard";
import { canGroupShapes, groupShapes, groupsOf, selectedGroups, ungroupShapes, unitOf, withMates } from "../services/canvas-shape-groups";
import { canvasShapeGroupStore, useEnteredShapeGroup } from "../services/canvas-shape-group-store";

interface Deps {
  nodes: Node[];
  patchNodeData: (id: string, patch: Record<string, unknown>) => void;
  setSelectedNodes: (ids: Set<string>) => void;
  /** What ⌘G and ⇧⌘G do when the selection holds more than drawn shapes: a Space. Off on a Board. */
  frame: { canGroup: boolean; canUngroup: boolean; group: () => void; ungroup: () => void };
}

/**
 * Group (⌘G) and Ungroup (⇧⌘G). Drawn shapes become one group that is picked and moved as one; a double-click goes
 * into it, Escape or a click elsewhere comes out. A selection with any other node in it makes a Space, as before.
 */
export function useShapeGroups({ nodes, patchNodeData, setSelectedNodes, frame }: Deps) {
  const entered = useEnteredShapeGroup();
  const boxes = useMemo(() => selectedGroups(nodes, entered), [nodes, entered]);
  const selected = nodes.filter((n) => n.selected);
  const onlyShapes = selected.length > 0 && selected.every((n) => n.type === "shape");

  const save = (next: Map<string, string[]>) => next.forEach((ids, id) => patchNodeData(id, { shapeGroups: ids.length > 0 ? ids : undefined }));
  const canGroup = onlyShapes ? canGroupShapes(nodes, entered) : frame.canGroup;
  const canUngroup = onlyShapes ? boxes.length > 0 : frame.canUngroup;
  const group = () => { if (onlyShapes) save(groupShapes(nodes, entered, crypto.randomUUID())); else frame.group(); };
  const ungroup = () => { if (onlyShapes) save(ungroupShapes(nodes, entered)); else frame.ungroup(); };

  const latest = useRef({ nodes, canGroup, canUngroup, group, ungroup, setSelectedNodes });
  useEffect(() => { latest.current = { nodes, canGroup, canUngroup, group, ungroup, setSelectedNodes }; });

  useEffect(() => { canvasShapeGroupStore.setBoxed(boxes.flatMap((b) => b.members)); }, [boxes]);
  // Nothing of the entered group is picked any more: the user went elsewhere.
  const stillInside = !entered || nodes.some((n) => n.selected && groupsOf(n).includes(entered));
  useEffect(() => { if (!stillInside) canvasShapeGroupStore.enter(null); }, [stillInside]);
  useEffect(() => () => { canvasShapeGroupStore.enter(null); canvasShapeGroupStore.setBoxed([]); }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isEditableCanvasKeyTarget(event.target)) return;
      const d = latest.current;
      const inside = canvasShapeGroupStore.entered();
      if (event.key === "Escape" && inside) {
        // One step out, with the group we were in picked as a whole.
        const mates = d.nodes.filter((n) => groupsOf(n).includes(inside));
        const ids = mates[0] ? groupsOf(mates[0]) : [];
        canvasShapeGroupStore.enter(ids[ids.indexOf(inside) - 1] ?? null);
        d.setSelectedNodes(new Set(mates.map((n) => n.id)));
        markEscapeHandled(event);
        event.stopPropagation();
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "g") return;
      // The key is only swallowed when there is something to do.
      if (event.shiftKey ? !d.canUngroup : !d.canGroup) return;
      event.preventDefault();
      if (event.shiftKey) d.ungroup(); else d.group();
    };
    // Before the shape's own double-click, which opens its text: on a group the first one only goes in.
    const onDoubleClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || isEditableCanvasKeyTarget(event.target)) return;
      // After a marquee React Flow lays one rectangle over the selection: look for the shape under it.
      const overlay = event.target.closest(".react-flow__nodesselection");
      const under = overlay ? document.elementsFromPoint(event.clientX, event.clientY) : [event.target];
      const id = under.map((el) => el.closest(".react-flow__node-shape")).find(Boolean)?.getAttribute("data-id");
      const { nodes: all, setSelectedNodes: select } = latest.current;
      const node = id ? all.find((n) => n.id === id) : undefined;
      const inside = canvasShapeGroupStore.entered();
      const unit = node ? unitOf(node, inside) : null;
      if (!node || !unit || withMates(all, [node], inside).length < 2) return;
      canvasShapeGroupStore.enter(unit);
      select(new Set(withMates(all, [node], unit).map((n) => n.id)));
      // A double-click on words still means "let me type".
      if ((node.data as CanvasShapeNodeData).shape === "text" && unitOf(node, unit) === null) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("dblclick", onDoubleClick, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("dblclick", onDoubleClick, true);
    };
  }, []);

  /** Dragged nodes with the mates that came along, for what happens on drop. */
  const dragged = useCallback((moved: Node[]) => withMates(latest.current.nodes, moved, canvasShapeGroupStore.entered()), []);
  return { boxes, onlyShapes, canGroup, canUngroup, group, ungroup, dragged };
}
