"use client";
import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { NodeResizer, useStore, type NodeProps } from "@xyflow/react";
import { Plus } from "lucide-react";
import { useFrameDropTarget } from "../../services/canvas-frame-drop-store";
import { canvasFrameEditStore, useFrameEditRequest } from "../../services/canvas-frame-edit-store";
import { frameColorCss, frameColorOf } from "../../services/canvas-frame-palette";
import { FRAME_CHROME_ZOOM, frameChromeForced } from "../../services/canvas-frame-space";
import { overviewTitleScale } from "../../services/canvas-frame-overview";
import { useFrameOverviewIsLast, useFrameOverviewMode, useFrameOverviewNeedsYou } from "../../services/canvas-frame-overview-store";
import { useFrameMemberStatus } from "../../hooks/useFrameMemberStatus";
import { useFrameActions } from "./frame-actions-context";
import { FrameTabMenu, type FrameMenuKind } from "./FrameTabMenu";
import { FrameSelectionPill } from "./FrameSelectionPill";
import { SpaceEmptyState } from "./SpaceEmptyState";
import { SpaceMinimizedMark, useSpaceMinimizedIds } from "./SpaceMinimizedMark";
import { useSpaceFocusFrameId } from "../../services/canvas-space-focus-store";

/**
 * A Frame, called a "Space" in every user-visible word: a titled region painted behind its members (array
 * order). The node wrapper is pointer-transparent (canvas-node-factory), so the empty inside passes clicks and
 * drags to the canvas (pan, marquee) and to the members on top. Only the inside label, the "+" button and the
 * four border strips re-enable the pointer: that is how a Space is selected and moved.
 *
 * Label (canvas-frames-dock redesign): INSIDE the box, top-left: colour dot, name, "N nodes" and a "needs you"
 * pill while a member waits for the user. Members are tiled below it (FRAME_LABEL_INSET). One "+" at the inside
 * top-right opens the add menu. Selected, ONE floating pill above the box (FrameSelectionPill) holds Add, the
 * colours, Fit and "⋯" (rename / delete).
 *
 * Chrome (decision 32): zoomed in, none of this is drawn (CanvasFrameChromeMarker + the CSS); it shows
 * zoomed out, in the Overview, as a drop target, and while renaming or with a menu open.
 *
 * Overview (decision 44): the label gives way to a header card above the box (colour dot, name, "4 nodes ·
 * needs you"), counter-scaled so it reads at the Overview zoom and capped to the Space's own width so it never
 * touches its neighbours; an empty Space shows a calm "Empty Space" state.
 *
 * Look (decision 7): a soft tint of the Space's colour from the top-left and a faint inset ring; a stronger
 * ring on hover, a clear ring and halo when selected, a slow breathing glow while it needs the user. Colour
 * comes from the --canvas-frame-* theme tokens (styles/canvas/canvas-frame-node.css).
 */
const MIN_W = 160;
const MIN_H = 100;

const statusWord = (status: string): string | null => (status === "idle" ? null : status === "needs-you" ? "needs you" : status);

export const FrameNode = memo(function FrameNode({ id, data, selected, width, height, dragging, positionAbsoluteX, positionAbsoluteY }: NodeProps) {
  const title = typeof data.title === "string" ? data.title : "";
  const colorId = typeof data.colorId === "string" ? data.colorId : undefined;
  const board = data.board === true;
  const actions = useFrameActions();
  const armedByDrop = useFrameDropTarget(id);
  const overview = useFrameOverviewMode(id);
  const overviewNeedsYou = useFrameOverviewNeedsYou(id);
  const lastHere = useFrameOverviewIsLast(id);
  const focusedHere = useSpaceFocusFrameId() === id;
  const { memberCount: allMembers, status } = useFrameMemberStatus(id);
  // The Space the Overview was opened from keeps its minimized panes hidden: they leave the count for the mark.
  const minimizedIds = useSpaceMinimizedIds(id, lastHere);
  const memberCount = allMembers - minimizedIds.length;
  const needsYou = overviewNeedsYou || status === "needs-you";
  const editRequested = useFrameEditRequest(id);
  // Selector returns 1 outside the overview so panning/zooming normally never re-renders a Space.
  const zoom = useStore((s) => (overview === "off" ? 1 : s.transform[2]));
  const minZoom = useStore((s) => s.minZoom);
  // Only a selected Space follows the zoom: its pill shows only while the chrome does.
  const chromeZoom = useStore((s) => (selected ? s.transform[2] < FRAME_CHROME_ZOOM : false));
  const focused = overview === "focus";
  const inOverview = overview !== "off";
  // Counter-scale the card around its bottom-left corner so it keeps a readable on-screen size.
  const cardScale = inOverview ? overviewTitleScale(zoom, minZoom) : 1;

  const boxRef = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [draft, setDraft] = useState(title);
  const inputRef = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState<{ kind: FrameMenuKind; anchor: DOMRect } | null>(null);

  const startEditing = useCallback(() => {
    setDraft(title);
    setEditing(true);
  }, [title]);

  // A request from Cmd+G / F2 opens the title for typing, then clears so it fires once.
  useEffect(() => {
    if (!editRequested) return;
    canvasFrameEditStore.request(null);
    startEditing();
  }, [editRequested, startEditing]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    if (draft.trim() && draft.trim() !== title) actions.rename(id, draft);
  };
  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation(); // typing must never reach canvas shortcuts
    if (e.key === "Enter") commit();
    else if (e.key === "Escape") setEditing(false);
  };

  const openMenu = useCallback((kind: FrameMenuKind, anchor: DOMRect) => setMenu({ kind, anchor }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const name = title || "Space";
  const word = statusWord(needsYou ? "needs-you" : status);
  const pillShown = Boolean(selected) && !inOverview && !editing && !dragging && !resizing && (chromeZoom || menu !== null);

  return (
    <div
      ref={boxRef}
      className="canvas-frame-node"
      data-board={data.board ? "true" : undefined}
      data-drop-target={armedByDrop ? "true" : undefined}
      data-overview={inOverview ? overview : undefined}
      data-empty={inOverview && memberCount === 0 ? "true" : undefined}
      data-chrome-force={frameChromeForced({ overview: inOverview, dropTarget: armedByDrop, editing, menuOpen: menu !== null }) ? "true" : undefined}
      data-selected={selected ? "true" : undefined}
      data-needs-you={needsYou ? "true" : undefined}
      data-space-focused={focusedHere && !inOverview ? "true" : undefined}
      data-frame-color={frameColorOf(colorId).id}
      style={{ "--frame-color": frameColorCss(colorId), ...(inOverview ? { "--ov-zoom": zoom } : null) } as React.CSSProperties}
    >
      <NodeResizer
        minWidth={MIN_W}
        minHeight={MIN_H}
        isVisible={Boolean(selected)}
        handleClassName="canvas-frame-resize-handle"
        lineClassName="canvas-frame-resize-line"
        onResizeStart={() => setResizing(true)}
        onResizeEnd={() => setResizing(false)}
      />
      <div className="canvas-frame-edge canvas-frame-edge--top" />
      <div className="canvas-frame-edge canvas-frame-edge--bottom" />
      <div className="canvas-frame-edge canvas-frame-edge--left" />
      <div className="canvas-frame-edge canvas-frame-edge--right" />
      {inOverview ? (
        <>
          <div
            className="canvas-frame-overview-card"
            data-testid="frame-overview-card"
            style={{
              transform: `scale(${cardScale})`,
              bottom: `calc(100% + ${8 / Math.max(zoom, 0.01)}px)`,
              maxWidth: width ? width / cardScale : undefined,
            }}
          >
            <i className="canvas-frame-overview-card-dot" aria-hidden="true" />
            <span className="canvas-frame-overview-card-title">{name}</span>
            <span className="canvas-frame-overview-card-label">
              {`${memberCount} ${memberCount === 1 ? "node" : "nodes"}${word ? ` · ${word}` : ""}`}
            </span>
            <SpaceMinimizedMark frameId={id} ids={minimizedIds} />
            {lastHere ? (
              <span data-testid="frame-overview-last" className="canvas-frame-overview-card-last">
                last here
              </span>
            ) : null}
            {focused ? (
              <span data-testid="frame-overview-enter" className="canvas-frame-overview-card-enter">
                Enter ↵
              </span>
            ) : null}
          </div>
          {memberCount === 0 ? (
            <div className="canvas-frame-overview-empty" data-testid="frame-overview-empty" style={{ transform: `translate(-50%, -50%) scale(${cardScale})` }}>
              {board ? "Empty board" : "Empty Space"}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div
            className="canvas-frame-label"
            data-testid="frame-title-tab"
            tabIndex={0}
            role="group"
            aria-label={`Space ${title}. Enter or F2 to rename.`}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return; // keys typed in the rename input are its own
              if (e.key === "Enter" || e.key === "F2") {
                e.preventDefault();
                e.stopPropagation();
                startEditing();
              }
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              startEditing();
            }}
          >
            <i className="canvas-frame-label-dot" aria-hidden="true" />
            {editing ? (
              <input
                ref={inputRef}
                className="canvas-frame-label-input nodrag nopan"
                value={draft}
                aria-label="Space name"
                maxLength={80}
                size={Math.max(8, draft.length + 1)}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onInputKeyDown}
                onBlur={commit}
                onPointerDown={(e) => e.stopPropagation()}
              />
            ) : (
              <span className="canvas-frame-label-title">{title}</span>
            )}
            {!editing ? <span className="canvas-frame-label-meta">{`${memberCount} ${memberCount === 1 ? "node" : "nodes"}`}</span> : null}
            {!editing && needsYou ? (
              <span className="canvas-frame-label-need" data-testid="frame-needs-you">
                needs you
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="canvas-frame-add nodrag nopan"
            aria-label={`Add to ${name}`}
            aria-haspopup="menu"
            title="Add to this Space"
            onClick={(e) => {
              e.stopPropagation();
              openMenu("add", e.currentTarget.getBoundingClientRect());
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        </>
      )}
      {focusedHere && !inOverview && !board && memberCount === 0 ? (
        <SpaceEmptyState frameId={id} name={name} onSearch={(anchor) => openMenu("add", anchor)} />
      ) : null}
      {pillShown ? (
        <FrameSelectionPill
          frameId={id}
          title={title}
          colorId={colorId}
          targetRef={boxRef}
          layoutKey={`${positionAbsoluteX},${positionAbsoluteY},${width},${height}`}
          openMenu={menu?.kind ?? null}
          onOpenMenu={openMenu}
        />
      ) : null}
      {menu ? (
        <FrameTabMenu kind={menu.kind} anchor={menu.anchor} frameId={id} memberCount={memberCount} onRename={startEditing} onClose={closeMenu} />
      ) : null}
    </div>
  );
});
