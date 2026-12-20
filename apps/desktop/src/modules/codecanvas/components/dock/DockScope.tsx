"use client";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useCanvasOcclusionLock } from "../../hooks/useCanvasOcclusionLock";

/**
 * The scope switch after an app's title ("All tasks 95 ▾"). It replaces the sidebars the full
 * surfaces carry (projects, ticket sources, saved views): in a 460px sheet a sidebar halves the
 * list, and the scope is chosen far less often than the list is read.
 */
export interface DockScopeItem {
  id: string;
  label: string;
  count?: number;
  /** A colour chip (projects) or an icon (views, sources). */
  color?: string;
  icon?: ReactNode;
  onSelect: () => void;
}

export interface DockScopeSection {
  /** Section heading, or none for the first block. */
  title?: string;
  items: readonly DockScopeItem[];
}

interface Props {
  /** What the button says (the current scope). */
  label: string;
  count?: number;
  color?: string;
  selectedId: string;
  sections: readonly DockScopeSection[];
  /** Last rows under a rule (Add ticket source, Show ignored …). */
  footer?: readonly DockScopeItem[];
}

export function DockScope({ label, count, color, selectedId, sections, footer }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useCanvasOcclusionLock(open, "dock-scope");

  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    (root?.querySelector<HTMLButtonElement>('[data-selected="true"]') ?? root?.querySelector<HTMLButtonElement>(".dock-scope-item"))?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!root?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // One Esc closes the menu only, not the Dock.
      event.stopPropagation();
      setOpen(false);
      rootRef.current?.querySelector<HTMLButtonElement>(".dock-scope")?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(event.currentTarget.querySelectorAll<HTMLButtonElement>(".dock-scope-item"))];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  const row = (item: DockScopeItem) => (
    <button
      key={item.id}
      type="button"
      role="menuitemradio"
      aria-checked={item.id === selectedId}
      data-selected={item.id === selectedId || undefined}
      className="dock-scope-item"
      onClick={() => {
        setOpen(false);
        item.onSelect();
      }}
    >
      {item.color ? <span className="dock-scope-chip" style={{ background: item.color }} aria-hidden /> : <span className="dock-scope-icon" aria-hidden>{item.icon}</span>}
      <span className="dock-scope-label">{item.label}</span>
      {item.count !== undefined ? <span className="dock-scope-count">{item.count}</span> : null}
    </button>
  );

  return (
    <div ref={rootRef} className="dock-scope-root">
      <button type="button" className="dock-scope" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {color ? <span className="dock-scope-chip" style={{ background: color }} aria-hidden /> : null}
        <span className="dock-scope-label">{label}</span>
        {count !== undefined ? <span className="dock-scope-count">{count}</span> : null}
        <ChevronDown size={13} strokeWidth={2} aria-hidden />
      </button>
      {open ? (
        <div className="dock-scope-menu" role="menu" aria-label={`${label} scope`} onKeyDown={onMenuKeyDown}>
          {sections.map((section, index) => (
            <div key={section.title ?? index} role="group" aria-label={section.title}>
              {section.title ? <div className="dock-scope-heading">{section.title}</div> : null}
              {section.items.map(row)}
            </div>
          ))}
          {footer?.length ? (
            <>
              <hr className="dock-scope-rule" />
              {footer.map(row)}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
