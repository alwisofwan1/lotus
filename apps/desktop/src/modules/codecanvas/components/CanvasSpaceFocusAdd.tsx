"use client";
// occlusion-exempt: the button sits in the Top Bar, above the canvas; the menu it opens (FrameTabMenu) holds its own lock.
import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Plus } from "lucide-react";
import { useSpaceFocusFrameId } from "../services/canvas-space-focus-store";
import { useSpaceFocusSlot } from "../services/canvas-space-focus-slot";
import { FrameTabMenu } from "./nodes/FrameTabMenu";

const noop = () => {};

/**
 * "Add ▾" in the Top Bar while a Space is in Focus. It opens the SAME add menu as the Space pill
 * (FrameTabMenu "add" → frame actions `spawn`), for the Space in Focus, anchored under this button.
 * The new pane joins that Space; the member-open re-tile (planFrameRetile, Space Focus rule) refills
 * the split with the camera kept in Focus, and a maximized pane goes back to the split first
 * (useCanvasSpaceMaximize), so the new pane is seen.
 *
 * Rendered from CanvasFrameChromeMarker, inside FrameActionsContext; a portal keeps that context.
 */
export function CanvasSpaceFocusAdd() {
  const slot = useSpaceFocusSlot();
  const frameId = useSpaceFocusFrameId();
  // Keyed by the Space: leaving Focus or switching Space unmounts it, so an open menu never comes back.
  return slot && frameId ? createPortal(<SpaceFocusAddButton key={frameId} frameId={frameId} />, slot) : null;
}

function SpaceFocusAddButton({ frameId }: { frameId: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  // The menu closes itself on any outside pointerdown, this button included; a press on the button
  // while open must then not open it again on click.
  const closingRef = useRef(false);
  const close = useCallback(() => setAnchor(null), []);

  const open = anchor !== null;
  return (
    <>
      <button
        type="button"
        className="canvas-nl-icon canvas-cc-btn canvas-space-focus-add"
        aria-label="Add to Space"
        title="Add a terminal, agent, note, browser or context to this Space"
        aria-haspopup="dialog"
        aria-expanded={open}
        data-active={open ? "true" : undefined}
        data-testid="space-focus-add"
        onPointerDown={() => {
          closingRef.current = open;
        }}
        onClick={(e) => {
          if (closingRef.current) {
            closingRef.current = false;
            return;
          }
          setAnchor(e.currentTarget.getBoundingClientRect());
        }}
      >
        <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
        <span className="canvas-space-focus-add-label">Add</span>
        <ChevronDown size={12} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {anchor ? <FrameTabMenu kind="add" anchor={anchor} frameId={frameId} memberCount={0} onRename={noop} onClose={close} /> : null}
    </>
  );
}
