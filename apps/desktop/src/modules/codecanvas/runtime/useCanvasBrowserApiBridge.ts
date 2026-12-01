"use client";
import { useEffect, useRef } from "react";
import type { Edge, Node } from "@xyflow/react";
import { navigateCanvasBrowser } from "@/lib/tauri/canvas-browser";
import { isTauri, loadTauriCore } from "@/lib/tauri/runtime";
import { bridgeResolveMcpRequest } from "@/lib/tauri-api";
import {
  handleCanvasBrowserApiEvent,
  type CanvasBrowserApiEvent,
} from "../services/canvas-browser-api-bridge";
import { safeTauriUnlisten } from "@/lib/tauri-listener-cleanup";

interface UseCanvasBrowserApiBridgeOptions {
  nodes: Node[];
  edges: Edge[];
  spawnBrowserNode: (parentTerminalId: string, url: string) => string;
  patchNodeData: (nodeId: string, patch: Record<string, unknown>) => void;
}

/**
 * Tauri event adapter for Canvas Browser API calls emitted by native/agent paths.
 * Keeps the page container free of listener lifecycle and stale-state refs.
 */
export function useCanvasBrowserApiBridge({
  nodes,
  edges,
  spawnBrowserNode,
  patchNodeData,
}: UseCanvasBrowserApiBridgeOptions) {
  const latestGraphRef = useRef({ nodes, edges });

  useEffect(() => {
    latestGraphRef.current = { nodes, edges };
  }, [nodes, edges]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlistenOpen: (() => void) | null = null;
    let unlistenNavigate: (() => void) | null = null;

    // The agent's request waits on `requestId` (Rust `ask_canvas`): answered once this Canvas has
    // acted. A terminal that is not on this Canvas gets no answer, since another window may hold it.
    const handle = (event: CanvasBrowserApiEvent, requestId?: string) => {
      const { nodes: latestNodes, edges: latestEdges } = latestGraphRef.current;
      const answer = (ok: boolean, error?: string) => {
        if (requestId) void bridgeResolveMcpRequest({ requestId, ok, error }).catch(() => {});
      };
      void handleCanvasBrowserApiEvent(event, {
        nodes: latestNodes,
        edges: latestEdges,
        spawnBrowserNode,
        patchNodeData,
        navigateBrowser: navigateCanvasBrowser,
      }).then(
        (nodeId) => {
          if (nodeId) answer(true);
        },
        (err: unknown) => {
          console.warn("[canvas-browser-api] request failed", err);
          answer(false, `The Canvas could not open the browser: ${err instanceof Error ? err.message : String(err)}`);
        },
      );
    };

    (async () => {
      await loadTauriCore();
      const { listen } = await import("@tauri-apps/api/event");
      const open = await listen<{ terminalId?: string; url?: string; label?: string; requestId?: string }>("canvas://browser-open", ({ payload }) => {
        if (payload?.terminalId && payload.url) {
          handle({
            kind: "open",
            terminalId: payload.terminalId,
            url: payload.url,
            label: payload.label,
          }, payload.requestId);
        }
      });
      const navigate = await listen<{ terminalId?: string; url?: string; requestId?: string }>("canvas://browser-navigate", ({ payload }) => {
        if (payload?.terminalId && payload.url) {
          handle({ kind: "navigate", terminalId: payload.terminalId, url: payload.url }, payload.requestId);
        }
      });
      if (disposed) {
        safeTauriUnlisten(open);
        safeTauriUnlisten(navigate);
        return;
      }
      unlistenOpen = open;
      unlistenNavigate = navigate;
    })().catch((err: unknown) => {
      if (!disposed) console.warn("[canvas-browser-api] listener setup failed", err);
    });

    return () => {
      disposed = true;
      safeTauriUnlisten(unlistenOpen);
      safeTauriUnlisten(unlistenNavigate);
    };
  }, [patchNodeData, spawnBrowserNode]);
}
