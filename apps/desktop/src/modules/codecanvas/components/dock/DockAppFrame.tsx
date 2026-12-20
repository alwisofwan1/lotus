"use client";
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";

/**
 * One frame for every Dock app (mockups/dock-redesign.html, option A "one stack"). Each app fills
 * the same four slots, so moving between Inbox, Tasks or Factory never changes where things are:
 *
 *   app bar  — the app's title, its scope switch (DockScope) and one primary action
 *   find     — one search row; filters live in it as chips (DockFind)
 *   body     — the list, full width; opening an item slides its detail over the list
 *   status   — one quiet line: sync state, counts, keys
 *
 * The detail is a navigation stack of depth one: Back or Esc returns to the list, with the list's
 * scroll position kept (the list stays mounted under the detail).
 */
export interface DockDetail {
  /** Changes when another item opens, so the detail starts at its top. */
  key: string;
  content: ReactNode;
  /** Back / Esc. */
  onBack: () => void;
  /** Extra buttons on the right of the detail's bar (Open full, ⋯). */
  actions?: ReactNode;
}

interface Props {
  title: string;
  /** The scope switch after the title (DockScope), or nothing for an app with one scope. */
  scope?: ReactNode;
  /** Right side of the app bar: a segmented switch and/or the one primary action. */
  actions?: ReactNode;
  /** The search row (DockFind). */
  find?: ReactNode;
  /** The list. */
  children: ReactNode;
  /** The open item, or null for the list. */
  detail?: DockDetail | null;
  /** The status line at the bottom. */
  status?: ReactNode;
}

export function DockAppFrame({ title, scope, actions, find, children, detail, status }: Props) {
  const detailRef = useRef<HTMLDivElement | null>(null);
  const pushed = Boolean(detail);
  const detailKey = detail?.key;

  // Opening an item moves focus into it, so the keyboard follows the eye; its scroll starts at the top.
  useEffect(() => {
    if (!detailKey) return;
    const node = detailRef.current;
    if (!node) return;
    node.scrollTop = 0;
    node.focus({ preventScroll: true });
  }, [detailKey]);

  const onDetailKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Esc in the detail goes back one step; it must not also close the Dock.
    if (event.key !== "Escape" || event.defaultPrevented || !detail) return;
    event.stopPropagation();
    detail.onBack();
  };

  return (
    <div className="dock-frame" data-pushed={pushed || undefined}>
      <header className="dock-appbar">
        <h2 className="dock-title">{title}</h2>
        {scope}
        <span className="dock-grow" />
        {actions}
      </header>
      {find}
      <div className="dock-body">
        <div className="dock-list" aria-hidden={pushed || undefined} inert={pushed || undefined}>
          {children}
        </div>
        <div
          ref={detailRef}
          className="dock-detail"
          role="region"
          aria-label={`${title} item`}
          tabIndex={-1}
          hidden={!pushed}
          onKeyDown={onDetailKeyDown}
        >
          {detail ? (
            <>
              <div className="dock-detail-bar">
                <button type="button" className="dock-back" onClick={detail.onBack}>
                  <ChevronLeft size={16} strokeWidth={1.9} aria-hidden />
                  {title}
                </button>
                <span className="dock-grow" />
                {detail.actions}
              </div>
              <div key={detail.key} className="dock-detail-body">
                {detail.content}
              </div>
            </>
          ) : null}
        </div>
      </div>
      {status ? <footer className="dock-status">{status}</footer> : null}
    </div>
  );
}

/** The one primary action of an app bar (New task, New run, …). */
export function DockPrimaryButton({ icon, label, onClick, disabled }: { icon?: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="dock-primary" onClick={onClick} disabled={disabled}>
      {icon}
      {label}
    </button>
  );
}

/** A small segmented switch for an app's views (Today / All / History). */
export function DockSeg<T extends string>({ value, options, onChange, label }: { value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; label: string }) {
  return (
    <div className="dock-seg" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The status line's live dot, then text. */
export function DockStatus({ live = true, children, keys = true }: { live?: boolean; children: ReactNode; keys?: boolean }) {
  return (
    <>
      <span className="dock-status-dot" data-live={live || undefined} aria-hidden />
      <span className="dock-status-text">{children}</span>
      {keys ? (
        <span className="dock-status-keys" aria-hidden>
          <kbd>↑↓</kbd>
          <kbd>↵</kbd>
          <kbd>esc</kbd>
        </span>
      ) : null}
    </>
  );
}
