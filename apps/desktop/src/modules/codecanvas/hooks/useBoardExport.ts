"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Edge, Node } from "@xyflow/react";
import { chordLetter, focusedSurfaceOwnsChord, hasPrimaryModifier } from "@/lib/hotkeys/platform-chords";
import type { CanvasShapeNodeData } from "../types/canvas";
import { isPageNode } from "../services/board-agent/board-page-draw";
import { groupsOf } from "../services/canvas-shape-groups";
import type { BoardAgent } from "./useBoardAgent";

export interface BoardPictureOf {
  nodes: readonly Node[];
  edges: readonly Edge[];
  /** What the picture is called. */
  name: string;
  /** Its file in Downloads. */
  file: string;
}

/** What to call these shapes: the name of the page or drawing they are, else how many there are. */
export function pictureName(nodes: readonly Node[], turns: ReadonlyArray<{ ids: readonly string[]; drawing: { title: string } | null }>): { name: string; file: string } {
  const page = nodes.length === 1 && isPageNode(nodes[0]) ? (nodes[0].data as CanvasShapeNodeData).areaLabel : null;
  const drawing = page ?? turns.find((turn) => nodes.every((n) => turn.ids.includes(n.id)))?.drawing?.title;
  if (drawing) return { name: drawing, file: drawing };
  const count = new Set(nodes.map((n) => groupsOf(n)[0] ?? n.id)).size;
  return count === 1 ? { name: "Drawing", file: "Drawing" } : { name: `${count} drawings`, file: "Board" };
}

/** ⇧⌘E, or the button under a selection: a picture of what is selected, or of the whole Board. */
export function useBoardExport({ agent, chosen, blocked, onPointer }: { agent: Pick<BoardAgent, "shapes" | "edges" | "turns">; chosen: readonly Node[]; blocked: boolean; onPointer: () => void }) {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  /** How wide the bar under the selection was: the bar of the picture grows out of it. */
  const [from, setFrom] = useState(0);
  const { shapes } = agent;
  const nodes = useMemo(() => (ids && !blocked ? shapes.filter((n) => ids.has(n.id)) : []), [ids, blocked, shapes]);
  const on: (BoardPictureOf & { from: number }) | null = nodes.length > 0 ? { nodes, from, edges: agent.edges, ...pictureName(nodes, agent.turns) } : null;

  const close = () => setIds(null);
  const toggle = () => {
    if (on) return close();
    const of = chosen.length > 0 ? chosen : agent.shapes;
    if (blocked || of.length === 0) return;
    // With a pen in hand its layer would take every click.
    onPointer();
    setFrom(document.querySelector<HTMLElement>(".board-bar")?.offsetWidth ?? 0);
    setIds(new Set(of.map((n) => n.id)));
  };

  const latest = useRef(toggle);
  useEffect(() => { latest.current = toggle; });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.shiftKey || event.altKey || event.repeat || !hasPrimaryModifier(event) || chordLetter(event) !== "e" || focusedSurfaceOwnsChord(event)) return;
      // Words still being typed into a shape are not on the Board yet.
      if (event.target instanceof Element && event.target.closest(".react-flow__node")?.contains(document.activeElement) && document.activeElement?.matches("textarea, input, [contenteditable='true']")) return;
      event.preventDefault();
      event.stopPropagation();
      latest.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return { on, toggle, close };
}
