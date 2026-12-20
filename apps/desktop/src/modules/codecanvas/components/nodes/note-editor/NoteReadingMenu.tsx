"use client";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useCanvasOcclusionLock } from "../../../hooks/useCanvasOcclusionLock";
import {
  NOTE_FACES,
  NOTE_LINE_HEIGHTS,
  NOTE_PAGE_WIDTHS,
  NOTE_SIZE_RANGE,
  setNoteReadingPrefs,
  useNoteReadingPrefs,
} from "./note-reading-prefs";

/** Three lines spaced like the option they stand for. */
function SpacingIcon({ gap }: { gap: number }) {
  const top = 12 - gap * 1.5;
  return (
    <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <path key={i} d={`M5 ${top + i * gap}h${i === 3 ? 9 : 14}`} />
      ))}
    </svg>
  );
}

function Segmented<T extends string>({ label, value, options, onPick, render }: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onPick: (value: T) => void;
  render?: (option: { value: T; label: string }, index: number) => ReactNode;
}) {
  return (
    <div className="cnr-seg" role="radiogroup" aria-label={label}>
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={render ? option.label : undefined}
          title={option.label}
          onClick={() => onPick(option.value)}
        >
          {render ? render(option, index) : option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The header's Aa button and its panel (mockups/note-glass.html): font, size, line height and
 * page width for every note. Each change applies at once; Esc or a click outside closes it.
 */
export function NoteReadingMenu() {
  const prefs = useNoteReadingPrefs();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useCanvasOcclusionLock(open, "note-reading-menu");

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const size = prefs.size ?? NOTE_SIZE_RANGE.fallback;
  const fill = ((size - NOTE_SIZE_RANGE.min) / (NOTE_SIZE_RANGE.max - NOTE_SIZE_RANGE.min)) * 100;
  const lineLabel = NOTE_LINE_HEIGHTS.find((l) => l.value === prefs.lineHeight)!.label;
  const widthLabel = NOTE_PAGE_WIDTHS.find((w) => w.value === prefs.width)!.label;

  return (
    <div ref={rootRef} className="cnr-root">
      <button
        type="button"
        className="cnh-act cnh-tool cnr-trigger"
        aria-label="Text settings"
        title="Text settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      >
        Aa
      </button>
      {open && (
        <div
          ref={panelRef}
          className="cnr-panel nodrag nowheel"
          role="dialog"
          aria-label="Text settings"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // Stopped so Esc closes only the panel, not edit mode or canvas focus.
            event.stopPropagation();
            setOpen(false);
          }}
        >
          <div className="cnr-row">
            <div className="cnr-label">Font</div>
            <Segmented
              label="Font"
              value={prefs.face}
              options={NOTE_FACES}
              onPick={(face) => setNoteReadingPrefs({ face })}
              render={(option) => (
                <span className="cnr-face">
                  <span style={{ fontFamily: NOTE_FACES.find((f) => f.value === option.value)!.family }}>Ag</span>
                  <small>{option.label}</small>
                </span>
              )}
            />
          </div>
          <div className="cnr-row">
            <div className="cnr-label">Size <b>{size}</b></div>
            <div className="cnr-size">
              <small aria-hidden>A</small>
              <input
                type="range"
                aria-label="Text size"
                min={NOTE_SIZE_RANGE.min}
                max={NOTE_SIZE_RANGE.max}
                step={NOTE_SIZE_RANGE.step}
                value={size}
                style={{ ["--cnr-fill" as string]: `${fill}%` }}
                onChange={(event) => setNoteReadingPrefs({ size: Number(event.target.value) })}
              />
              <big aria-hidden>A</big>
            </div>
          </div>
          <div className="cnr-row">
            <div className="cnr-label">Line height <b>{lineLabel}</b></div>
            <Segmented
              label="Line height"
              value={prefs.lineHeight}
              options={NOTE_LINE_HEIGHTS}
              onPick={(lineHeight) => setNoteReadingPrefs({ lineHeight })}
              render={(_, index) => <SpacingIcon gap={3 + index * 1.25} />}
            />
          </div>
          <div className="cnr-row">
            <div className="cnr-label">Page width <b>{widthLabel}</b></div>
            <Segmented label="Page width" value={prefs.width} options={NOTE_PAGE_WIDTHS} onPick={(width) => setNoteReadingPrefs({ width })} />
          </div>
          <div className="cnr-foot">
            <button type="button" onClick={() => setNoteReadingPrefs(null)}>Reset</button>
          </div>
        </div>
      )}
    </div>
  );
}
