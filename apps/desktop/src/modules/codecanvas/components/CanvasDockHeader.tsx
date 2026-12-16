"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { MoreHorizontal, PanelRightClose, X } from "lucide-react";
import type { CanvasDockApp, CanvasDockWaiting } from "../hooks/useCanvasDock";
import { useDockedOccluder } from "../hooks/useDockedOccluder";

/** The four tabs that are always there; `fleet` keeps its id so saved state and callers still work. */
const TABS: readonly { app: CanvasDockApp; label: string }[] = [
  { app: "inbox", label: "Inbox" },
  { app: "fleet", label: "Agents" },
  { app: "tasks", label: "Tasks" },
  { app: "code", label: "Code" },
];

/** The ⋯ menu's apps. While one shows, it joins the tab row as a fifth, active tab. */
const MORE: readonly { app: CanvasDockApp; label: string; hint: string }[] = [
  { app: "automation", label: "Automation", hint: "Schedules and triggers" },
  { app: "factory", label: "Factory", hint: "Runs from tickets" },
];

export function dockTabId(baseId: string, app: CanvasDockApp): string {
  return `${baseId}-tab-${app}`;
}

interface Props {
  /** A prefix for the tab ids, so the body can name the tab that labels it. */
  baseId: string;
  app: CanvasDockApp;
  /** What the Inbox holds: the count pill shows when it is above 0. */
  inboxCount: number;
  waiting: readonly CanvasDockWaiting[];
  wide: boolean;
  onShow: (app: CanvasDockApp) => void;
  onToggleWide: () => void;
  onClose: () => void;
  toggleChord: string;
  widenChord: string;
}

/**
 * The Dock sheet's header (mockup `canvas-frames-dock-redesign`, `.dhead`): the app tabs on the
 * left, then ⋯ (Automation, Factory), Widen and Close. Tabs follow the WAI-ARIA tabs pattern: one
 * tab stop, arrows move and select.
 */
export function CanvasDockHeader({ baseId, app, inboxCount, waiting, wide, onShow, onToggleWide, onClose, toggleChord, widenChord }: Props) {
  const extra = MORE.find((item) => item.app === app);
  const tabs = extra ? [...TABS, { app: extra.app, label: extra.label }] : TABS;
  const tabListRef = useRef<HTMLDivElement | null>(null);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const next =
      event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    const target = tabs[next];
    onShow(target.app);
    const id = dockTabId(baseId, target.app);
    [...(tabListRef.current?.children ?? [])].find((el): el is HTMLElement => el.id === id)?.focus();
  };

  return (
    <div className="canvas-dock-head">
      <div ref={tabListRef} className="canvas-dock-tabs" role="tablist" aria-label="Dock apps">
        {tabs.map((tab, index) => {
          const selected = tab.app === app;
          const count = tab.app === "inbox" ? inboxCount : 0;
          return (
            <button
              key={tab.app}
              id={dockTabId(baseId, tab.app)}
              type="button"
              role="tab"
              className="canvas-dock-tab"
              aria-selected={selected}
              aria-controls={`${baseId}-panel`}
              aria-label={count > 0 ? `${tab.label}, ${count} waiting` : tab.label}
              tabIndex={selected ? 0 : -1}
              onClick={() => onShow(tab.app)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              {tab.label}
              {count > 0 ? (
                <span className="canvas-dock-tab-count" aria-hidden>
                  {count > 99 ? "99+" : count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <DockMoreMenu waiting={waiting} onShow={onShow} />
      <button
        type="button"
        className="canvas-dock-icon-btn"
        aria-label={wide ? "Narrow the Dock" : "Widen the Dock"}
        title={`${wide ? "Narrow" : "Widen"}${widenChord ? ` · ${widenChord}` : ""}`}
        aria-pressed={wide}
        onClick={onToggleWide}
      >
        <PanelRightClose size={15} strokeWidth={1.75} style={wide ? undefined : { transform: "scaleX(-1)" }} />
      </button>
      <button
        type="button"
        className="canvas-dock-icon-btn"
        aria-label="Close Dock"
        title={`Close Dock · Esc${toggleChord ? ` · ${toggleChord}` : ""}`}
        onClick={onClose}
      >
        <X size={15} strokeWidth={1.75} />
      </button>
    </div>
  );
}

/** ⋯: Automation and Factory, each with what waits in it or a short hint. */
function DockMoreMenu({ waiting, onShow }: { waiting: readonly CanvasDockWaiting[]; onShow: (app: CanvasDockApp) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // A native browser WebView paints over the DOM: while open, Browser Nodes clip away from the menu.
  useDockedOccluder(menuRef, open, { force: true, edge: "top" });

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>("[role='menuitem']")?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as globalThis.Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // The menu closes; the Dock stays.
      event.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    items[(at + step + items.length) % items.length]?.focus();
  };

  return (
    <div ref={rootRef} className="canvas-dock-more">
      <button
        ref={buttonRef}
        type="button"
        className="canvas-dock-icon-btn"
        aria-label="More Dock apps"
        title="Automation, Factory"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <MoreHorizontal size={15} strokeWidth={1.75} />
      </button>
      {open ? (
        <div ref={menuRef} className="canvas-dock-menu" role="menu" aria-label="More Dock apps" onKeyDown={onMenuKeyDown}>
          {MORE.map((item) => {
            const count = waiting.find((entry) => entry.app === item.app)?.count ?? 0;
            return (
              <button
                key={item.app}
                type="button"
                role="menuitem"
                className="canvas-dock-menu-item"
                onClick={() => {
                  setOpen(false);
                  onShow(item.app);
                }}
              >
                {item.label}
                <small>{count > 0 ? `${count} waiting` : item.hint}</small>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
