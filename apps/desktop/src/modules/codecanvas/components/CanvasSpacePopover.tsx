"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { Node } from "@xyflow/react";
import { useCanvasOcclusionLock } from "../hooks/useCanvasOcclusionLock";
import { markEscapeHandled } from "../services/canvas-escape-layer";
import { FRAME_COLORS, frameColorCss, frameColorOf } from "../services/canvas-frame-palette";
import { frameStatusTone } from "../services/canvas-frame-switcher";
import { SPACE_AGENT_STATUS_WORD, buildSpaceSummary } from "../services/canvas-space-popover";
import type { AgentStatusSnapshot } from "../services/agent-status-registry";
import type { FrameActions } from "./nodes/frame-actions-context";

/** What the Space popover reads and writes: the board, the agent roster and the Frame actions. */
export interface SpacePopoverSource {
  nodes: readonly Node[];
  snapshots: ReadonlyArray<Pick<AgentStatusSnapshot, "id" | "name" | "status">>;
  actions: Pick<FrameActions, "rename" | "recolor">;
}

interface Props extends SpacePopoverSource {
  frameId: string;
  /** The pill that opened it: the popover hangs under it, and a press on it is the pill's own toggle. */
  anchor: HTMLElement;
  onClose: () => void;
}

const WIDTH = 320;

/**
 * The focused Space's popover (Space Focus 7/7, mockup canvas-smart-split-full.html `toggleSpacePop`):
 * rename inline, pick one of the six Space colours, and read what is inside. Changes go through the
 * Frame actions, so the Frame tab, the pill and the Focus backdrop tint follow on their own.
 *
 * It is a role="dialog" and marks its Escape handled, so Space Focus never also leaves on that key.
 * Escape in the name field with an edit pending only drops the edit; otherwise it closes the popover.
 * Mounted only while open, so the occlusion lock lives exactly as long as the popover does.
 */
export function CanvasSpacePopover({ frameId, anchor, nodes, snapshots, actions, onClose }: Props) {
  const summary = useMemo(() => buildSpaceSummary(nodes, frameId, snapshots), [nodes, frameId, snapshots]);
  const [draft, setDraft] = useState(summary.name);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useCanvasOcclusionLock(true, "space-popover");

  const save = () => {
    const next = draft.trim();
    if (next && next !== summary.name) actions.rename(frameId, next);
  };
  // The latest values for the window listeners, which are bound once.
  const live = useRef({ draft, name: summary.name, onClose, save });
  useLayoutEffect(() => {
    live.current = { draft, name: summary.name, onClose, save };
  });

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as globalThis.Node;
      if (ref.current?.contains(target) || anchor.contains(target)) return;
      // Clicking away keeps a typed name, the way the Frame tab's own rename does on blur.
      live.current.save();
      live.current.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      markEscapeHandled(e);
      e.stopPropagation();
      const { draft: d, name } = live.current;
      if (document.activeElement === inputRef.current && d !== name) {
        setDraft(name);
        return;
      }
      live.current.onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [anchor]);

  const rect = anchor.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left + rect.width / 2 - WIDTH / 2, window.innerWidth - WIDTH - 8));
  const current = frameColorOf(summary.colorId).id;

  return createPortal(
    <div
      ref={ref}
      className="canvas-space-pop nodrag nopan"
      role="dialog"
      aria-label={`Space ${summary.name}`}
      data-testid="space-popover"
      style={{ left, top: rect.bottom + 8, width: WIDTH, "--space-color": frameColorCss(summary.colorId) } as CSSProperties}
    >
      <div className="canvas-space-pop-name">
        <i className="canvas-space-pop-dot" aria-hidden="true" />
        <input
          ref={inputRef}
          className="canvas-space-pop-input"
          value={draft}
          aria-label="Space name"
          maxLength={80}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            save();
            onClose();
          }}
        />
      </div>
      <div className="canvas-space-pop-swatches" role="group" aria-label="Space colour">
        {FRAME_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            className="canvas-space-pop-swatch"
            aria-label={c.name}
            title={c.name}
            aria-pressed={c.id === current}
            style={{ "--swatch": frameColorCss(c.id) } as CSSProperties}
            onClick={() => actions.recolor(frameId, c.id)}
          />
        ))}
      </div>
      <div className="canvas-space-pop-ctx" data-testid="space-popover-summary">
        <div className="canvas-space-pop-head">
          <span>{summary.headline}</span>
          {summary.needsYou ? <span className="canvas-space-pop-need">needs you</span> : null}
        </div>
        {summary.agents.length > 0 ? (
          <ul className="canvas-space-pop-agents" aria-label="Agents in this Space">
            {summary.agents.map((a) => (
              <li key={a.id} className="canvas-space-pop-agent" data-tone={frameStatusTone(a.status)}>
                <i className="canvas-space-pop-agent-dot" aria-hidden="true" />
                <span className="canvas-space-pop-agent-name">{a.name}</span>
                <span className="canvas-space-pop-agent-status">{SPACE_AGENT_STATUS_WORD[a.status]}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="canvas-space-pop-empty">No agents in this Space yet</div>
        )}
      </div>
    </div>,
    // Inside the canvas shell, so the canvas theme tokens (scoped there) reach it.
    anchor.closest<HTMLElement>(".codecanvas-shell") ?? document.body,
  );
}
