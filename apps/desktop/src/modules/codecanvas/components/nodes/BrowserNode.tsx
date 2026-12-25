"use client";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useStore, type NodeProps } from "@xyflow/react";
import { focusCanvasMainWebview } from "@/lib/tauri/canvas-browser";
import { canvasSlot } from "@/modules/browser/domain/page-id";
import { untouched } from "@/modules/browser/domain/preview-tabs";
import { PageRoomContext } from "@/modules/browser/native/page-room";
import { takeDesign } from "@/modules/browser/store/design-notes-store";
import { placeOf, restoreLook, usePage } from "@/modules/browser/store/pages";
import { startAt, tabsOf, usePreviewTabs } from "@/modules/browser/store/preview-tabs-store";
import { BrowserStage } from "@/modules/browser/ui/BrowserStage";
import { useAgentAtWork } from "../../hooks/useAgentAtWork";
import { useCanvasPageRoom } from "../../hooks/useCanvasPageRoom";
import { getActiveProjectRootDir } from "../../services/canvas-active-project";
import { webAddress } from "../../services/canvas-browser";
import { useCanvasOcclusionBlocked } from "../../services/canvas-occlusion-store";
import { useSpaceMinimizedHidden } from "../../services/canvas-space-minimize-store";
import { nodeDisplayName } from "../../services/nl-command/node-index";
import { sendToNode, type MessageTarget } from "../../services/terminal-message";
import type { BrowserNodePatch, CanvasBrowserNodeData } from "../../types/canvas";
import { BrowserNodeNotes } from "./BrowserNodeNotes";
import { CanvasNodeFocusAction } from "./CanvasNodeFocusAction";
import { CanvasNodeFrame } from "./CanvasNodeFrame";
import { PaneGrip } from "./PaneGrip";

// Mockup: mockups/browser-canvas.html. A Canvas browser is the Lotus Browser of Chat and Code
// (modules/browser) in a node; here is only what the board adds: where its page draws, the terminal it
// is wired to, and the node's own row.

export const BrowserNode = memo(function BrowserNode({ id, data, selected, dragging }: NodeProps) {
  const node = data as CanvasBrowserNodeData;
  const { parentTerminalId, dispatchCommand, onClose } = node;
  const [resizing, setResizing] = useState(false);
  const blocked = useCanvasOcclusionBlocked();
  // Minimized in a Space it is only made invisible, which a native page does not see.
  const room = useCanvasPageRoom(useSpaceMinimizedHidden(id));
  const parked = Boolean(dragging) || resizing || blocked;
  const pages = useMemo(() => ({ room, parked }), [room, parked]);
  // The keyboard may be in the page that steps aside; the panel over it needs Esc.
  useEffect(() => {
    if (blocked) void focusCanvasMainWebview().catch(() => {});
  }, [blocked]);

  const [head, setHead] = useState<HTMLElement | null>(null);
  const browser = canvasSlot(parentTerminalId || id);
  const close = () => (dispatchCommand ? dispatchCommand({ kind: "close-node", nodeId: id }) : onClose?.(id));
  return (
    <CanvasNodeFrame
      kind="browser"
      selected={selected}
      minWidth={420}
      minHeight={320}
      onResizeChange={setResizing}
      header={
        <div className="canvas-node-header canvas-browser-head">
          <PaneGrip />
          <div ref={setHead} className="canvas-browser-bar nodrag nopan nowheel" />
          <div className="canvas-browser-acts nodrag">
            {dispatchCommand && <CanvasNodeFocusAction className="cnh-act" onFocus={() => dispatchCommand({ kind: "focus-node", nodeId: id })} />}
            <button type="button" className="cnh-act cnh-act--close pane-ctl" title="Close browser" aria-label="Close browser" onClick={close}>
              <X size={13} aria-hidden />
            </button>
          </div>
        </div>
      }
    >
      <div className="canvas-browser-body nodrag nopan nowheel">
        <PageRoomContext.Provider value={pages}>
          {/* Wired to another terminal it is another browser. */}
          {head && <CanvasBrowserStage key={browser} id={id} browser={browser} node={node} head={head} selected={Boolean(selected)} />}
        </PageRoomContext.Provider>
      </div>
    </CanvasNodeFrame>
  );
});

const OLD_SIZES = ["desktop", "tablet", "mobile"] as const;
/** The size a board saved before the browser kept its own. */
function oldView({ viewportMode, viewportOrientation }: CanvasBrowserNodeData) {
  const mode = OLD_SIZES.find((size) => size === viewportMode);
  return mode ? { mode, rotated: viewportOrientation === (mode === "desktop" ? "portrait" : "landscape"), zoom: 1 } : null;
}

function CanvasBrowserStage({ id, browser, node, head, selected }: { id: string; browser: string; node: CanvasBrowserNodeData; head: HTMLElement; selected: boolean }) {
  const { parentTerminalId, parentRuntimePaneId, dispatchCommand } = node;
  // Its tabs are kept by themselves; the board's address is for one that has none.
  useState(() => {
    if (!untouched(tabsOf(browser))) return;
    startAt(browser, webAddress(node.url));
    const view = oldView(node);
    if (view) restoreLook(browser, { view, home: null });
  });

  // One way only: the board keeps where the browser is, for its name and for agents that ask.
  const { tabs, on } = usePreviewTabs(browser);
  const asked = tabs.find((tab) => tab.slot === on)?.url ?? null;
  const page = usePage(on, asked);
  const url = asked && (placeOf(page) ?? asked);
  const { title } = page;
  useEffect(() => {
    const now: BrowserNodePatch = { url: url ?? "", state: url ? "active" : "disconnected", ...(title ? { pageTitle: title } : {}) };
    // Only what is new: each patch draws the board again, and that makes a new `dispatchCommand`.
    if (now.url === node.url && now.state === node.state && (!title || title === node.pageTitle)) return;
    dispatchCommand?.({ kind: "patch-browser", nodeId: id, patch: now });
  }, [dispatchCommand, id, url, title, node.url, node.state, node.pageTitle]);

  const parentName = useStore(useCallback((flow) => {
    const parent = parentTerminalId ? flow.nodeLookup.get(parentTerminalId) : undefined;
    return parent?.type ? nodeDisplayName(parent.type, parent.data) : "";
  }, [parentTerminalId]));
  const agent = parentName || "Agent";
  const working = useAgentAtWork(parentTerminalId, parentRuntimePaneId ?? parentTerminalId);
  const target = useMemo<MessageTarget | null>(() => (parentTerminalId ? { nodeId: parentTerminalId, paneId: parentRuntimePaneId ?? parentTerminalId } : null), [parentTerminalId, parentRuntimePaneId]);
  return (
    <BrowserStage
      browser={browser}
      reader={{ kind: "terminal", id: parentTerminalId || id }}
      agentName={agent}
      agentOf={(_slot, who) => ({ name: who ?? agent, working })}
      root={getActiveProjectRootDir() || undefined}
      working={working}
      shortcut={selected}
      head={head}
      tray={<BrowserNodeNotes owner={browser} agent={agent} target={target} />}
      movable={false}
      onNotes={(slot, report) => takeDesign({ slot, owner: browser, saveTo: id }, report)}
      // It waits in the agent's prompt, so the human can add to it.
      onAsk={target ? (text) => void sendToNode(target, text.replace(/\s*\n\s*/g, " "), false) : undefined}
    />
  );
}
