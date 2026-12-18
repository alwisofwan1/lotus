"use client";
// occlusion-exempt: the button sits in the Top Bar, above the canvas; the menu it opens (FrameTabMenu) holds its own lock.
import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus } from "lucide-react";
import { useOverviewFromSpace } from "../services/canvas-frame-overview-store";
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
 * In the Overview opened from a Space it stays where it was, dimmed and disabled (mockup
 * canvas-space-overview-merge): the Overview adds nothing, and the Top Bar does not jump.
 *
 * Rendered from CanvasFrameChromeMarker, inside FrameActionsContext; a portal keeps that context.
 */
export function CanvasSpaceFocusAdd() {
  const slot = useSpaceFocusSlot();
  const frameId = useSpaceFocusFrameId();
  const fromSpace = useOverviewFromSpace();
  if (!slot) return null;
  // Keyed by the Space: leaving Focus or switching Space unmounts it, so an open menu never comes back.
  if (frameId) return createPortal(<SpaceFocusAddButton key={frameId} frameId={frameId} />, slot);
  return fromSpace ? createPortal(<SpaceFocusAddButton key="overview" frameId={fromSpace} disabled />, slot) : null;
}

function SpaceFocusAddButton({ frameId, disabled = false }: { frameId: string; disabled?: boolean }) {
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
        title={disabled ? "Enter a Space to add to it" : "Add a terminal, agent, note, browser or context to this Space"}
        disabled={disabled}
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
        <Plus size={12} strokeWidth={2.5} aria-hidden="true" />
        <span className="canvas-space-focus-add-label">Add</span>
      </button>
      {anchor ? <FrameTabMenu kind="add" anchor={anchor} frameId={frameId} memberCount={0} onRename={noop} onClose={close} /> : null}
    </>
  );
}
