"use client";
import { memo, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Bot, Heading, ImagePlus, ListChecks, Table2 } from "lucide-react";
import { useCanvasOcclusionLock } from "../../hooks/useCanvasOcclusionLock";
import { NoteReadingMenu } from "./note-editor/NoteReadingMenu";

/** The largest table the header's size picker offers; bigger tables grow with the + strips. */
export const NOTE_TABLE_PICKER_MAX = { rows: 6, cols: 6 } as const;

export interface NoteToolbarActions {
  /** Turns the block at the caret into a section heading, or back into text. */
  onTextStyle: () => void;
  onChecklist: () => void;
  onInsertTable: (size: { rows: number; cols: number }) => void;
  onImage?: () => void;
  onAgent?: () => void;
}

function ToolButton({ label, onPress, pressed, children }: { label: string; onPress: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      className="cnh-act cnh-tool"
      aria-label={label}
      title={label}
      aria-expanded={pressed}
      onClick={(event) => {
        event.stopPropagation();
        onPress();
      }}
    >
      {children}
    </button>
  );
}

/**
 * The size picker under the Table tool: hover a cell to pick rows × columns, click to insert.
 * Arrow keys move the pick and Enter inserts, so it works without a pointer.
 */
function TableSizePicker({ onPick, onClose }: { onPick: (size: { rows: number; cols: number }) => void; onClose: () => void }) {
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => gridRef.current?.focus(), []);
  const { rows: maxRows, cols: maxCols } = NOTE_TABLE_PICKER_MAX;

  return (
    <div
      ref={gridRef}
      className="cnh-table-picker nodrag nowheel"
      role="dialog"
      aria-label="Insert table"
      tabIndex={-1}
      onKeyDown={(event) => {
        const clamp = (value: number, max: number) => Math.min(max, Math.max(1, value));
        const moves: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] };
        const move = moves[event.key];
        if (move) {
          event.preventDefault();
          setSize((s) => ({ rows: clamp(s.rows + move[0], maxRows), cols: clamp(s.cols + move[1], maxCols) }));
        } else if (event.key === "Enter") {
          event.preventDefault();
          onPick(size);
        } else if (event.key === "Escape") {
          // Stopped so Esc closes only the picker, not edit mode or canvas focus.
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="cnh-table-grid" style={{ gridTemplateColumns: `repeat(${maxCols}, 16px)` }}>
        {Array.from({ length: maxRows * maxCols }, (_, i) => {
          const row = Math.floor(i / maxCols) + 1;
          const col = (i % maxCols) + 1;
          return (
            <button
              key={i}
              type="button"
              tabIndex={-1}
              aria-label={`${row} by ${col}`}
              data-on={(row <= size.rows && col <= size.cols) || undefined}
              onPointerEnter={() => setSize({ rows: row, cols: col })}
              onClick={(event) => {
                event.stopPropagation();
                onPick({ rows: row, cols: col });
              }}
            />
          );
        })}
      </div>
      <div className="cnh-table-size">
        {size.rows} × {size.cols} table
      </div>
    </div>
  );
}

/**
 * The note's header tools (mockups/note-dia-table.html): text style, checklist, table, image and
 * agent, before the ··· menu. They replace the quick-add chips an empty note used to show at the
 * bottom, so the same actions sit in one place for every note.
 */
export const NoteNodeToolbar = memo(function NoteNodeToolbar({ onTextStyle, onChecklist, onInsertTable, onImage, onAgent }: NoteToolbarActions) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useCanvasOcclusionLock(pickerOpen, "note-table-picker");

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setPickerOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [pickerOpen]);

  return (
    <div ref={rootRef} className="cnh-tools" role="toolbar" aria-label="Note tools">
      <NoteReadingMenu />
      <span className="cnh-vsep" aria-hidden />
      <ToolButton label="Heading" onPress={onTextStyle}>
        <Heading size={15} aria-hidden />
      </ToolButton>
      <ToolButton label="Checklist" onPress={onChecklist}>
        <ListChecks size={15} aria-hidden />
      </ToolButton>
      <ToolButton label="Table" pressed={pickerOpen} onPress={() => setPickerOpen((open) => !open)}>
        <Table2 size={15} aria-hidden />
      </ToolButton>
      {onImage && (
        <ToolButton label="Image" onPress={onImage}>
          <ImagePlus size={15} aria-hidden />
        </ToolButton>
      )}
      {onAgent && (
        <ToolButton label="Send to agent" onPress={onAgent}>
          <Bot size={15} aria-hidden />
        </ToolButton>
      )}
      <span className="cnh-vsep" aria-hidden />
      {pickerOpen && (
        <TableSizePicker
          onClose={() => setPickerOpen(false)}
          onPick={(size) => {
            setPickerOpen(false);
            onInsertTable(size);
          }}
        />
      )}
    </div>
  );
});
