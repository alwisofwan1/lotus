"use client";
import { canvasSlot } from "@/modules/browser/domain/page-id";
import { useAgentBrowsers } from "@/modules/browser/store/agent-tabs";
import { pairedBrowserNode, type CanvasBrowserGraph } from "../services/canvas-browser";

interface CanvasAgentBrowsers extends CanvasBrowserGraph {
  spawnBrowserNode: (terminalId: string, url: string) => string;
}

/** The agent in a Canvas terminal uses the browser wired to it; it gets one when it has none. */
export function useCanvasAgentBrowsers({ nodes, edges, spawnBrowserNode }: CanvasAgentBrowsers): void {
  useAgentBrowsers("terminal", (terminal, _pane, make) => {
    if (!pairedBrowserNode(terminal, { nodes, edges })) {
      if (!make || !nodes.some((node) => node.id === terminal)) return [];
      spawnBrowserNode(terminal, "about:blank");
    }
    return [canvasSlot(terminal)];
  });
}
