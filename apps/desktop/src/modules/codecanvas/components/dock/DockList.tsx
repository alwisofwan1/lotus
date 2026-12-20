"use client";
import type { KeyboardEvent, ReactNode } from "react";

/**
 * The list parts of a Dock app: a group heading and a two-line row. Rows are buttons in a plain
 * list; ↑/↓ move between them and Enter opens one, so the keyboard works the same in every app.
 */
export function DockGroup({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="dock-group" aria-label={title}>
      <h3 className="dock-group-head">
        {title}
        {count !== undefined ? <b>{count}</b> : null}
      </h3>
      <div className="dock-group-rows">{children}</div>
    </section>
  );
}

interface RowProps {
  /** Status ring, dot or icon. */
  lead?: ReactNode;
  title: ReactNode;
  /** Second line: id · source · time. */
  meta?: ReactNode;
  /** Right side at rest: a pill, an avatar, a time. Hover swaps it for `hoverActions`. */
  side?: ReactNode;
  hoverActions?: ReactNode;
  selected?: boolean;
  /** An extra line under the meta (Factory's stage bar). */
  extra?: ReactNode;
  /** Gets the pressed row, so a caller can hand focus back to it. */
  onOpen: (row: HTMLElement) => void;
}

function moveFocus(event: KeyboardEvent<HTMLElement>, step: 1 | -1) {
  const list = event.currentTarget.closest(".dock-list");
  if (!list) return;
  const rows = [...list.querySelectorAll<HTMLElement>(".dock-row-main")];
  const at = rows.indexOf(event.currentTarget);
  const next = rows[at + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

export function DockRow({ lead, title, meta, side, hoverActions, selected, extra, onOpen }: RowProps) {
  return (
    <div className="dock-row" data-selected={selected || undefined}>
      <button
        type="button"
        className="dock-row-main"
        aria-current={selected || undefined}
        onClick={(event) => onOpen(event.currentTarget)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") moveFocus(event, 1);
          if (event.key === "ArrowUp") moveFocus(event, -1);
        }}
      >
        {lead ? <span className="dock-row-lead">{lead}</span> : null}
        <span className="dock-row-text">
          <span className="dock-row-title">{title}</span>
          {meta ? <span className="dock-row-meta">{meta}</span> : null}
          {extra}
        </span>
        {side ? <span className="dock-row-side">{side}</span> : null}
      </button>
      {hoverActions ? <span className="dock-row-actions">{hoverActions}</span> : null}
    </div>
  );
}

/** Focuses the first row of the list this element sits in (the find row's ↓). */
export function focusFirstDockRow(from: Element | null) {
  from?.closest(".dock-frame")?.querySelector<HTMLElement>(".dock-row-main")?.focus();
}

/** A centred empty state for a list or a scope with nothing in it. */
export function DockEmpty({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="dock-empty">
      {icon ? <span className="dock-empty-icon" aria-hidden>{icon}</span> : null}
      <p className="dock-empty-title">{title}</p>
      {hint ? <p className="dock-empty-hint">{hint}</p> : null}
      {action}
    </div>
  );
}
