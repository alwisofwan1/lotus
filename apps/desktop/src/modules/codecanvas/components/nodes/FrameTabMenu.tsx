"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pencil, SquareDashed, Trash2 } from "lucide-react";
import { useCanvasOcclusionLock } from "../../hooks/useCanvasOcclusionLock";
import { useFrameActions } from "./frame-actions-context";
import { SpaceAddPanel } from "./SpaceAddPanel";

export type FrameMenuKind = "add" | "more";

interface Props {
  kind: FrameMenuKind;
  /** Screen rect of the button that opened the menu. */
  anchor: DOMRect;
  frameId: string;
  memberCount: number;
  onRename: () => void;
  onClose: () => void;
}

/**
 * The two small Space menus, as a portal so they stay a readable size at any canvas zoom. "add" is the glass
 * Add panel (SpaceAddPanel: search + tiles) for the inside "+", the pill's "Add ▾" and the Top Bar "Add"; "more" is the pill's "⋯":
 * rename / delete. Colour and Fit live inline in the selection pill (FrameSelectionPill). Mounted only while
 * open, so the occlusion lock (browser WebViews park beneath it) lives exactly as long as the menu does.
 */
export function FrameTabMenu({ kind, anchor, frameId, memberCount, onRename, onClose }: Props) {
  const actions = useFrameActions();
  const ref = useRef<HTMLDivElement>(null);
  useCanvasOcclusionLock(true, kind === "add" ? "frame-add-menu" : "frame-more-menu");
  const [place, setPlace] = useState<MenuPlace | null>(null);

  // Measure before paint, so the menu never shows a frame past the window edge.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setPlace(placeMenu(anchor, el.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }));
  }, [anchor]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as globalThis.Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    ref.current?.querySelector<HTMLElement>("input, [role='menuitem']")?.focus();
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };

  const content = (
    <div
      ref={ref}
      className={`${kind === "add" ? "canvas-space-add" : "canvas-frame-tab-menu"} nodrag nopan`}
      role={kind === "add" ? "dialog" : "menu"}
      data-space-add={kind === "add" ? "" : undefined}
      aria-label={kind === "add" ? "Add to Space" : "Space menu"}
      data-testid={kind === "add" ? "frame-add-menu" : "frame-more-menu"}
      data-side={place?.side}
      style={{
        left: place?.left ?? anchor.left,
        top: place?.top ?? anchor.bottom + MENU_GAP,
      }}
    >
      {kind === "add" ? (
        <SpaceAddPanel frameId={frameId} onDone={onClose} />
      ) : (
        <>
          <button type="button" role="menuitem" className="canvas-frame-tab-menu-item" onClick={run(onRename)}>
            <Pencil size={15} aria-hidden="true" />
            <span className="canvas-frame-tab-menu-label">Rename</span>
            <kbd className="canvas-frame-tab-menu-key">F2</kbd>
          </button>
          <div className="canvas-frame-tab-menu-sep" role="separator" />
          <button type="button" role="menuitem" className="canvas-frame-tab-menu-item" onClick={run(() => actions.deleteKeepMembers(frameId))}>
            <SquareDashed size={15} aria-hidden="true" />
            <span className="canvas-frame-tab-menu-label">
              Delete Space
              <small>{memberCount === 0 ? "Empty Space" : `Keeps ${memberCount} ${memberCount === 1 ? "node" : "nodes"}, loose`}</small>
            </span>
            <kbd className="canvas-frame-tab-menu-key">Del</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="canvas-frame-tab-menu-item canvas-frame-tab-menu-item--danger"
            onClick={run(() => actions.requestDeleteWithContents(frameId))}
          >
            <Trash2 size={15} aria-hidden="true" />
            <span className="canvas-frame-tab-menu-label">Delete with contents…</span>
          </button>
        </>
      )}
    </div>
  );
  // Inside the shell, so the canvas theme tokens (--canvas-text, --cc-chrome-*) reach the menu.
  return createPortal(content, document.querySelector(".codecanvas-shell") ?? document.body);
}

const MENU_GAP = 6;
const EDGE = 8;

export interface MenuPlace {
  left: number;
  top: number;
  /** The anchor side the menu grows from; drives the CSS transform-origin. */
  side: "start" | "end";
}

/**
 * Left-align under the anchor; when that would cross the window's right edge (the Top Bar "Add" sits
 * at the far right), right-align to the anchor instead. Always keep EDGE px inside the window, and open
 * upward when there is no room below.
 */
export function placeMenu(
  anchor: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  menu: Pick<DOMRect, "width" | "height">,
  view: { width: number; height: number },
): MenuPlace {
  const fitsStart = anchor.left + menu.width <= view.width - EDGE;
  const side = fitsStart ? "start" : "end";
  const rawLeft = fitsStart ? anchor.left : anchor.right - menu.width;
  const left = Math.max(EDGE, Math.min(rawLeft, view.width - EDGE - menu.width));
  const below = anchor.bottom + MENU_GAP;
  const top = below + menu.height <= view.height - EDGE ? below : Math.max(EDGE, anchor.top - MENU_GAP - menu.height);
  return { left, top, side };
}
