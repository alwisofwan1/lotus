"use client";
import { Fragment, useEffect, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { computePosition, flip, offset, shift } from "@floating-ui/dom";
import { ArrowDownAZ, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Copy, PanelTop, Trash2 } from "lucide-react";
import { acquireCanvasOcclusion } from "../../../services/canvas-occlusion-store";
import { canRunNoteTableAction, runNoteTableAction, type NoteTableAction } from "./note-table";

export type NoteTableMenuKind = "column" | "row";

interface MenuEntry {
  action: NoteTableAction;
  label: string;
  icon: ReactNode;
  danger?: boolean;
  /** Draw a hairline above this entry. */
  divider?: boolean;
}

export const NOTE_TABLE_MENU: Record<NoteTableMenuKind, MenuEntry[]> = {
  column: [
    { action: "insertColumnLeft", label: "Insert column left", icon: <ArrowLeftToLine size={14} aria-hidden /> },
    { action: "insertColumnRight", label: "Insert column right", icon: <ArrowRightToLine size={14} aria-hidden /> },
    { action: "sortColumnAsc", label: "Sort A→Z", icon: <ArrowDownAZ size={14} aria-hidden /> },
    { action: "toggleHeaderRow", label: "Toggle header row", icon: <PanelTop size={14} aria-hidden />, divider: true },
    { action: "deleteColumn", label: "Delete column", icon: <Trash2 size={14} aria-hidden />, danger: true, divider: true },
  ],
  row: [
    { action: "insertRowAbove", label: "Insert row above", icon: <ArrowUpToLine size={14} aria-hidden /> },
    { action: "insertRowBelow", label: "Insert row below", icon: <ArrowDownToLine size={14} aria-hidden /> },
    { action: "duplicateRow", label: "Duplicate row", icon: <Copy size={14} aria-hidden /> },
    { action: "deleteRow", label: "Delete row", icon: <Trash2 size={14} aria-hidden />, danger: true, divider: true },
  ],
};

/** Note tokens the menu reads. It mounts outside the note, so it copies them from the note. */
const NOTE_TOKENS = ["--nv-ink", "--nv-ink-body", "--nv-ink-muted", "--nv-ink-quiet", "--nv-rule", "--nv-paper", "--nv-paper-sunk", "--nv-sage-wash", "--nv-font-body", "--note-raise", "--note-ink-06", "--note-ink-10", "--note-ink-18"];

interface Props {
  editor: Editor;
  kind: NoteTableMenuKind;
  cellPos: number;
  anchor: HTMLElement;
  onClose: () => void;
}

/**
 * The row/column menu of a note table. Mounted on .codecanvas-shell at a fixed viewport position
 * (like the slash menu), so the canvas transform cannot clip or scale it.
 */
export function NoteTableMenu({ editor, kind, cellPos, anchor, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const host = typeof document === "undefined" ? null : (document.querySelector(".codecanvas-shell") ?? document.body);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const source = getComputedStyle(anchor);
    for (const token of NOTE_TOKENS) {
      const value = source.getPropertyValue(token);
      if (value) el.style.setProperty(token, value);
    }
    void computePosition(anchor, el, {
      placement: "bottom-start",
      strategy: "fixed",
      middleware: [offset(6), flip({ padding: 8 }), shift({ padding: 8 })],
    }).then(({ x, y }) => {
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    });
  }, [anchor]);

  useEffect(() => acquireCanvasOcclusion("note-table-menu"), []);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && (ref.current?.contains(target) || anchor.contains(target))) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("mousedown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, onClose]);

  if (!host) return null;
  return createPortal(
    // preventDefault on mousedown keeps the editor's caret where it is until an action runs.
    <div
      ref={ref}
      className="canvas-note-table-menu nodrag nowheel"
      role="menu"
      aria-label={kind === "column" ? "Column actions" : "Row actions"}
      style={{ position: "fixed", left: 0, top: 0, zIndex: 60 }}
      onMouseDown={(event) => event.preventDefault()}
    >
      {NOTE_TABLE_MENU[kind].map((entry) => (
        <Fragment key={entry.action}>
          {entry.divider && <hr className="canvas-note-table-menu-rule" role="separator" />}
          <button
            type="button"
            role="menuitem"
            className={`canvas-note-table-menu-item${entry.danger ? " is-danger" : ""}`}
            disabled={!canRunNoteTableAction(editor.state, cellPos, entry.action)}
            onClick={() => {
              runNoteTableAction(editor, cellPos, entry.action);
              onClose();
            }}
          >
            <span className="canvas-note-table-menu-icon">{entry.icon}</span>
            {entry.label}
          </button>
        </Fragment>
      ))}
    </div>,
    host,
  );
}
