"use client";
import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { Bot, CircleCheck, Code2, Factory, Inbox, PanelRightClose, X, Zap, type LucideIcon } from "lucide-react";
import type { CanvasDockApp, CanvasDockWaiting } from "../hooks/useCanvasDock";

/**
 * Every Dock app, in one row (mockups/dock-redesign.html, option A). `fleet` keeps its id so saved
 * state and callers still work. Automation and Factory used to hide behind ⋯; a hidden app is an
 * app nobody finds, and six icons fit in 460px when only the active one carries its label.
 */
export const DOCK_APPS: readonly { app: CanvasDockApp; label: string; icon: LucideIcon }[] = [
  { app: "inbox", label: "Inbox", icon: Inbox },
  { app: "fleet", label: "Agents", icon: Bot },
  { app: "tasks", label: "Tasks", icon: CircleCheck },
  { app: "code", label: "Code", icon: Code2 },
  { app: "automation", label: "Automation", icon: Zap },
  { app: "factory", label: "Factory", icon: Factory },
];

export function dockTabId(baseId: string, app: CanvasDockApp): string {
  return `${baseId}-tab-${app}`;
}

interface Props {
  /** A prefix for the tab ids, so the body can name the tab that labels it. */
  baseId: string;
  app: CanvasDockApp;
  /** What the Inbox holds. */
  inboxCount: number;
  /** What waits in the other apps (Automation, Factory): their tab carries a dot. */
  waiting: readonly CanvasDockWaiting[];
  wide: boolean;
  onShow: (app: CanvasDockApp) => void;
  onToggleWide: () => void;
  onClose: () => void;
  toggleChord: string;
  widenChord: string;
}

/**
 * The Dock sheet's app row: the six apps as tabs, then Widen and Close. Tabs follow the WAI-ARIA
 * tabs pattern: one tab stop, arrows move and select. An inactive tab is its icon only (its name is
 * the tooltip and the accessible name). The Inbox always shows its count — it is where waiting
 * things gather; another app shows a dot until it is the active one.
 */
export function CanvasDockHeader({ baseId, app, inboxCount, waiting, wide, onShow, onToggleWide, onClose, toggleChord, widenChord }: Props) {
  const tabListRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  useDockTabThumb(tabListRef, thumbRef, app);
  const countOf = (tab: CanvasDockApp) =>
    tab === "inbox" ? inboxCount : waiting.filter((item) => item.app === tab).reduce((sum, item) => sum + item.count, 0);

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = DOCK_APPS.length - 1;
    const next =
      event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    const target = DOCK_APPS[next];
    onShow(target.app);
    const id = dockTabId(baseId, target.app);
    [...(tabListRef.current?.children ?? [])].find((el): el is HTMLElement => el.id === id)?.focus();
  };

  return (
    <div className="canvas-dock-head">
      <div ref={tabListRef} className="canvas-dock-tabs" role="tablist" aria-label="Dock apps">
        <span ref={thumbRef} className="canvas-dock-tab-thumb" aria-hidden />
        {DOCK_APPS.map((tab, index) => {
          const selected = tab.app === app;
          const count = countOf(tab.app);
          const Icon = tab.icon;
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
              title={selected ? undefined : tab.label}
              tabIndex={selected ? 0 : -1}
              onClick={() => onShow(tab.app)}
              onKeyDown={(event) => onTabKeyDown(event, index)}
            >
              <Icon size={15} strokeWidth={1.75} aria-hidden />
              <span className="canvas-dock-tab-label">{tab.label}</span>
              {count > 0 ? (
                selected || tab.app === "inbox" ? (
                  <span className="canvas-dock-tab-count" aria-hidden>
                    {count > 99 ? "99+" : count}
                  </span>
                ) : (
                  <span className="canvas-dock-tab-dot" aria-hidden />
                )
              ) : null}
            </button>
          );
        })}
      </div>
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

/**
 * The raised tile behind the selected tab, as ONE element that slides between tabs. The selected
 * tab's label opens while the last one's closes (both CSS, same duration and curve), so the thumb
 * aims at where the tab WILL be: each tab's icon-only width plus, for the selected one, its label's
 * full width. Measuring the tab itself would aim at the half-open start and then jump.
 */
/** The icon–label gap (.canvas-dock-tab gap); a closed label pulls it shut with a negative margin. */
const LABEL_GAP = 6;

function useDockTabThumb(listRef: RefObject<HTMLDivElement | null>, thumbRef: RefObject<HTMLSpanElement | null>, app: CanvasDockApp) {
  const placedRef = useRef(false);
  useLayoutEffect(() => {
    const list = listRef.current;
    const thumb = thumbRef.current;
    if (!list || !thumb) return;
    const place = (animate: boolean) => {
      const tabs = [...list.querySelectorAll<HTMLElement>(".canvas-dock-tab")];
      const gap = parseFloat(getComputedStyle(list).columnGap) || 0;
      let left = 0;
      for (const tab of tabs) {
        const label = tab.querySelector<HTMLElement>(".canvas-dock-tab-label");
        // Now (maybe mid-transition): the label's width and its margin, which closes the icon gap.
        const labelNow = label ? label.offsetWidth + (parseFloat(getComputedStyle(label).marginLeft) || 0) : 0;
        const selected = tab.getAttribute("aria-selected") === "true";
        // Final: open = the label's full width at margin 0; closed = no width, margin -LABEL_GAP.
        const labelEnd = label ? (selected ? label.scrollWidth : -LABEL_GAP) : 0;
        const width = tab.offsetWidth - labelNow + labelEnd;
        if (selected) {
          thumb.style.transition = animate ? "" : "none";
          thumb.style.width = `${width}px`;
          thumb.style.transform = `translateX(${left}px)`;
          thumb.style.opacity = "1";
          return;
        }
        left += width + gap;
      }
    };
    // First placement lands without a slide; later ones animate.
    place(placedRef.current);
    placedRef.current = true;
    // A ResizeObserver reports once as soon as it observes; that first report must not cancel the
    // slide that just started. Later reports (the Dock widening) re-place without animating.
    let first = true;
    const observer = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      place(false);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [listRef, thumbRef, app]);
}
