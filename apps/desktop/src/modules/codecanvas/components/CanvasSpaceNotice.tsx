"use client";
// occlusion-exempt: a small one-line chip low and centred (role status/note), not a modal or menu; it parks nothing.
import { X } from "lucide-react";
import type { SpaceNotice } from "../services/canvas-space-notice";

/** The Notice Lane: one line above the prompt, with at most one action and a dismiss. */
export function CanvasSpaceNotice({ notice }: { notice: SpaceNotice | null }) {
  if (!notice) return null;
  const status = notice.kind === "status";
  return (
    <div
      key={notice.key}
      className="canvas-space-notice"
      data-kind={notice.kind}
      role={status ? "status" : "note"}
      aria-label={status ? undefined : "Space suggestion"}
      data-testid={status ? "frame-membership-toast" : "frame-suggestion"}
    >
      <span className="canvas-space-notice-text">{notice.text}</span>
      {notice.action ? (
        <button type="button" className="canvas-space-notice-act" onClick={notice.action.run}>
          {notice.action.label}
        </button>
      ) : null}
      {notice.secondary ? (
        <button type="button" className="canvas-space-notice-act" onClick={notice.secondary.run}>
          {notice.secondary.label}
        </button>
      ) : null}
      {notice.onDismiss ? (
        <button type="button" className="canvas-space-notice-x" onClick={notice.onDismiss} aria-label="Dismiss suggestion">
          <X size={14} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
