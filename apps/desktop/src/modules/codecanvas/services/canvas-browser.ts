import type { Edge, Node } from "@xyflow/react";

import { canvasSlot } from "@/modules/browser/domain/page-id";
import { addressOf } from "@/modules/browser/domain/preview";
import { closeBrowser, openAddress, tabsOf } from "@/modules/browser/store/preview-tabs-store";

// Which Lotus Browser (modules/browser) a Browser node shows. A browser goes by the terminal it is
// wired to, so the agent there finds it; one with no terminal goes by its own node.

type BoardNode = Pick<Node, "id" | "type" | "data">;
export interface CanvasBrowserGraph {
  nodes: readonly BoardNode[];
  edges: readonly Pick<Edge, "source" | "target">[];
}

/** The browser of a Browser node. */
export function browserOfNode(node: BoardNode, edges: CanvasBrowserGraph["edges"] = []): string {
  const parent = node.data?.parentTerminalId;
  const wired = typeof parent === "string" && parent ? parent : edges.find((edge) => edge.target === node.id)?.source;
  return canvasSlot(wired ?? node.id);
}

/** The page a Browser node shows now, as native code knows it. */
export const slotOnScreen = (node: BoardNode): string => tabsOf(browserOfNode(node)).on;

export function pairedBrowserNode(terminalId: string, { nodes, edges }: CanvasBrowserGraph): BoardNode | null {
  return nodes.find((node) => node.type === "browser" && edges.some((edge) => edge.source === terminalId && edge.target === node.id)) ?? null;
}

/** The address a node or a command carries; null for an empty one ("about:blank"). */
export const webAddress = (url: unknown): string | null => (typeof url === "string" && !url.startsWith("about:") ? addressOf(url) : null);

/**
 * Opens `url` in the browser wired to `terminalId`, with a new node when it has none. Returns the node;
 * null when that terminal is not on this board, so nothing of another project lands here.
 */
export function openForTerminal(terminalId: string, url: string | undefined, graph: CanvasBrowserGraph, spawnBrowserNode: (terminalId: string, url: string) => string): string | null {
  const paired = pairedBrowserNode(terminalId, graph);
  if (!paired && !graph.nodes.some((node) => node.id === terminalId)) return null;
  const nodeId = paired?.id ?? spawnBrowserNode(terminalId, url ?? "about:blank");
  const address = webAddress(url);
  if (address) openAddress(canvasSlot(terminalId), address);
  return nodeId;
}

/** Those nodes are gone for good: their pages end. Leaving the board only hides them. */
export function endBrowsersOf(nodes: readonly BoardNode[], edges: CanvasBrowserGraph["edges"]): void {
  for (const node of nodes) if (node.type === "browser") closeBrowser(browserOfNode(node, edges));
}
