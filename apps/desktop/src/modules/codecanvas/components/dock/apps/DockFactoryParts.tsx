"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ExternalLink, Factory, ListFilter, SquareArrowOutUpRight } from "lucide-react";
import {
  factoryRefLabel,
  factoryRowKey,
  factoryRunElapsedMs,
  formatElapsed,
  type FactoryRunRow,
} from "@/modules/factory";
import { DockRow } from "../DockList";
import { useCanvasOcclusionLock } from "../../../hooks/useCanvasOcclusionLock";
import {
  FACTORY_DOCK_FILTERS,
  factoryIssueUrl,
  factoryRowMeta,
  factoryRowPill,
  factoryStep,
  type FactoryDockFilter,
} from "./dock-factory-model";

/** The thin stage strip under a run's meta: done, going (pulses), waiting on you, failed, not yet. */
export function DockFactoryStages({ row }: { row: Pick<FactoryRunRow, "progress" | "state"> }) {
  const step = factoryStep(row);
  if (!step) return null;
  return (
    <span className="dock-fa-stages" role="img" aria-label={`${step.label}, step ${step.n} of ${step.of}`}>
      {step.segments.map((status, i) => (
        <i key={i} data-status={status} />
      ))}
    </span>
  );
}

export function DockFactoryLead({ group }: { group: FactoryRunRow["group"] }) {
  return (
    <span className="dock-fa-lead" data-group={group}>
      <Factory size={15} strokeWidth={1.8} aria-hidden />
    </span>
  );
}

/** One run as a Dock row: ticket key + title, where it is, the stage strip, a pill. */
export function DockFactoryRunRow({
  row,
  now,
  showRepo,
  selected,
  onOpen,
  openUrl,
}: {
  row: FactoryRunRow;
  now: number;
  showRepo: boolean;
  selected: boolean;
  onOpen: (key: string) => void;
  openUrl: (url: string) => void;
}) {
  const pill = factoryRowPill(row);
  const meta = [...factoryRowMeta(row), showRepo ? row.repo : null, formatElapsed(factoryRunElapsedMs(row, now)), row.spentUsd !== null ? `$${row.spentUsd.toFixed(2)}` : null].filter(
    (part): part is string => Boolean(part),
  );
  return (
    <DockRow
      lead={<DockFactoryLead group={row.group} />}
      title={`${factoryRefLabel(row.issue)} · ${row.title}`}
      meta={meta.map((part, i) => (
        <span key={i} className="dock-fa-meta-part">
          {part}
        </span>
      ))}
      extra={<DockFactoryStages row={row} />}
      side={
        <span className="dock-fa-pill" data-tone={pill.tone}>
          {pill.label}
        </span>
      }
      hoverActions={
        <>
          {row.prUrl ? (
            <button type="button" className="dock-fa-icon" aria-label="Open pull request" title="Open pull request" onClick={() => openUrl(row.prUrl!)}>
              <SquareArrowOutUpRight size={14} strokeWidth={1.9} aria-hidden />
            </button>
          ) : null}
          <button type="button" className="dock-fa-icon" aria-label="Open ticket" title="Open ticket" onClick={() => openUrl(factoryIssueUrl(row))}>
            <ExternalLink size={14} strokeWidth={1.9} aria-hidden />
          </button>
        </>
      }
      selected={selected}
      onOpen={() => onOpen(factoryRowKey(row))}
    />
  );
}

/** The find row's trailing filter button: a small menu of the three state chips, one at a time. */
export function DockFactoryFilterMenu({
  value,
  counts,
  onChange,
}: {
  value: FactoryDockFilter | null;
  counts: Record<FactoryDockFilter, number>;
  onChange: (filter: FactoryDockFilter | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useCanvasOcclusionLock(open, "dock-factory-filter");

  useEffect(() => {
    if (!open) return;
    const root = rootRef.current;
    (root?.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? root?.querySelector<HTMLButtonElement>('[role="menuitemradio"]'))?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!root?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      // One Esc closes the menu, not the Dock.
      event.stopPropagation();
      setOpen(false);
      rootRef.current?.querySelector<HTMLButtonElement>(".dock-fa-filter")?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    items[event.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length]?.focus();
  };

  return (
    <div ref={rootRef} className="dock-fa-filter-root">
      <button
        type="button"
        className="dock-fa-icon dock-fa-filter"
        aria-label="Filter runs"
        title="Filter runs"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        <ListFilter size={14} strokeWidth={1.9} aria-hidden />
      </button>
      {open ? (
        <div className="dock-scope-menu dock-fa-filter-menu" role="menu" aria-label="Filter runs" onKeyDown={onKeyDown}>
          {FACTORY_DOCK_FILTERS.map((filter) => (
            <button
              key={filter.id}
              type="button"
              role="menuitemradio"
              aria-checked={value === filter.id}
              data-selected={value === filter.id || undefined}
              className="dock-scope-item"
              onClick={() => {
                setOpen(false);
                onChange(value === filter.id ? null : filter.id);
              }}
            >
              <span className="dock-scope-icon" aria-hidden>
                {value === filter.id ? <Check size={13} strokeWidth={2} /> : null}
              </span>
              <span className="dock-scope-label">{filter.label}</span>
              <span className="dock-scope-count">{counts[filter.id]}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
