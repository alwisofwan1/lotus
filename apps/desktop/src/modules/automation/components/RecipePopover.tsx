"use client";

import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const GAP = 6;
const MARGIN = 12;

/**
 * A small editor that opens under a word of an automation's sentence (mockup › 03: change it where
 * you read it). It stays put while open and closes on Escape, a click outside, or when the page
 * scrolls away from its word; focus goes into it on open and back to the word on close.
 */
export function RecipePopover({ anchor, label, onClose, children }: { anchor: HTMLElement; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const closeRef = useRef(onClose);

  useEffect(() => {
    closeRef.current = onClose;
  });

  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const r = anchor.getBoundingClientRect();
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    const left = Math.max(MARGIN, Math.min(r.left, window.innerWidth - width - MARGIN));
    const below = r.bottom + GAP;
    const top = below + height > window.innerHeight - MARGIN && r.top - GAP - height > MARGIN ? r.top - GAP - height : below;
    // Measuring needs the box laid out first, so the position can only be set after it renders.
    setPos({ top, left });
    box.querySelector<HTMLElement>("input, select, textarea, button:not(.au-pop-close)")?.focus({ preventScroll: true });
  }, [anchor]);

  useEffect(() => {
    const close = (refocus: boolean) => {
      closeRef.current();
      if (refocus) anchor.focus({ preventScroll: true });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close(true);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.contains(t)) return;
      // A menu the editor opened (a select's list, a portal) is not "outside".
      if ((t as Element).closest?.("[role='listbox'], [role='menu'], [data-radix-popper-content-wrapper]")) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (ref.current?.contains(e.target as Node)) return;
      close(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor]);

  return (
    <div
      ref={ref}
      className="au-pop"
      role="dialog"
      aria-label={label}
      style={pos ? { top: pos.top, left: pos.left } : { top: 0, left: 0, visibility: "hidden" }}
    >
      <div className="au-pop-head">
        <span className="au-pop-title">{label}</span>
        <button
          type="button"
          className="rs-icon-button au-pop-close"
          aria-label="Close"
          onClick={() => {
            onClose();
            anchor.focus({ preventScroll: true });
          }}
        >
          <X size={13} aria-hidden />
        </button>
      </div>
      <div className="au-pop-body">{children}</div>
    </div>
  );
}
