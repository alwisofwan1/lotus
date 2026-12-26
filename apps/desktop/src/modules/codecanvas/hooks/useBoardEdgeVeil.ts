"use client";
import { useLayoutEffect } from "react";
import { useStore, type Node } from "@xyflow/react";
import { edgesOutsideBoard } from "../services/canvas-board-rules";

/** While a Board is in Focus, hides every wire that does not belong to it (canvas-space-split.css), like its nodes. */
export function useBoardEdgeVeil(host: HTMLElement | null, nodes: readonly Node[], frameId: string | null): void {
  const edges = useStore((s) => s.edges);
  // No dependency list: React Flow can remount an edge, which drops the attribute.
  useLayoutEffect(() => {
    const outside = new Set(edgesOutsideBoard(nodes, edges, frameId));
    for (const el of host?.querySelectorAll<HTMLElement | SVGElement>(".react-flow__edge") ?? []) {
      el.toggleAttribute("data-space-hidden", outside.has(el.dataset.id ?? ""));
    }
  });
  useLayoutEffect(
    () => () => {
      for (const el of host?.querySelectorAll(".react-flow__edge[data-space-hidden]") ?? []) el.removeAttribute("data-space-hidden");
    },
    [host],
  );
}
