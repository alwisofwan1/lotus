"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { Editor } from "@tiptap/core";
import { Ellipsis, Plus } from "lucide-react";
import { appendNoteTableColumn, appendNoteTableRow, cellPosAround, noteTableCellInfo } from "./note-table";
import { NoteTableMenu, type NoteTableMenuKind } from "./NoteTableMenu";

interface Box { left: number; top: number; width: number; height: number }
interface Handle { box: Box; cellPos: number }
interface Layout { frame: Box; tablePos: number; addColumn: Box; addRow: Box; column: Handle | null; row: Handle | null }
interface OpenMenu { kind: NoteTableMenuKind; cellPos: number; anchor: HTMLElement }

/** Width kept free at a table's right edge for the add-column strip (note-table.css: .tableWrapper). */
const GUTTER = 28;

function viewDom(editor: Editor): HTMLElement | null {
  if (editor.isDestroyed) return null;
  try { return editor.view.dom as HTMLElement; } catch { return null; }
}

/** Doc position just before the cell a DOM cell renders, or null. */
function cellPosOfDom(editor: Editor, cell: Element): number | null {
  try { return cellPosAround(editor.state, editor.view.posAtDOM(cell, 0)); } catch { return null; }
}

const boxStyle = (box: Box): CSSProperties => ({ left: box.left, top: box.top, width: box.width, height: box.height });

/**
 * Notion-style table controls for an editable note: a "+" strip at the right edge (new column),
 * one under the table (new row), and a "⋯" handle on the hovered column's header cell and row's
 * first cell that opens the row/column menu. Drawn as an overlay laid exactly over the editor
 * shell, so the ProseMirror DOM — and the saved Markdown — never carries them. Read mode draws
 * nothing.
 *
 * The overlay is a SIBLING of the shell, not a portal into it: on unmount Tiptap's EditorContent
 * moves every child of the shell into a detached div, and React then fails to remove a portal
 * that lived there ("The node to be removed is not a child of this node").
 */
export function NoteTableControls({ editor, editable }: { editor: Editor | null; editable: boolean }) {
  const [shell, setShell] = useState<HTMLElement | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const hover = useRef<{ table: HTMLTableElement | null; cell: HTMLTableCellElement | null }>({ table: null, cell: null });
  const overlay = useRef<HTMLDivElement>(null);
  const frame = useRef<number | null>(null);
  const menuOpen = useRef(false);
  const leaveRef = useRef<((event: MouseEvent) => void) | null>(null);
  useEffect(() => { menuOpen.current = menu !== null; }, [menu]);
  // Leaving edit mode drops the controls and any open menu ("adjust state while rendering").
  const [seenEditable, setSeenEditable] = useState(editable);
  if (seenEditable !== editable) {
    setSeenEditable(editable);
    setLayout(null);
    setMenu(null);
  }

  useEffect(() => {
    if (!editor) return;
    const find = () => setShell(viewDom(editor)?.parentElement ?? null);
    find();
    editor.on("mount", find);
    editor.on("create", find);
    return () => { editor.off("mount", find); editor.off("create", find); };
  }, [editor]);

  const measure = useCallback(() => {
    frame.current = null;
    const dom = editor ? viewDom(editor) : null;
    if (!editor || !dom || !shell || !editable) { setLayout(null); return; }
    let { table, cell } = hover.current;
    if (table && !dom.contains(table)) table = cell = null;
    if (cell && (!table || !table.contains(cell))) cell = null;
    if (!table && editor.isFocused) {
      const pos = cellPosAround(editor.state, editor.state.selection.from);
      const node = pos === null ? null : (editor.view.nodeDOM(pos) as HTMLElement | null);
      cell = node instanceof HTMLTableCellElement ? node : null;
      table = cell?.closest("table") ?? null;
    }
    const firstCell = table?.querySelector("td, th");
    const tableInfo = firstCell ? noteTableCellInfo(editor.state, cellPosOfDom(editor, firstCell) ?? -1) : null;
    if (!table || !tableInfo) { setLayout(null); return; }

    const shellRect = shell.getBoundingClientRect();
    // The canvas zooms the note with a CSS transform: rects are in screen pixels, the overlay in CSS pixels.
    const scale = shell.offsetWidth ? shellRect.width / shell.offsetWidth : 1;
    const toBox = (left: number, top: number, right: number, bottom: number): Box => ({
      left: (left - shellRect.left) / scale,
      top: (top - shellRect.top) / scale,
      width: (right - left) / scale,
      height: (bottom - top) / scale,
    });
    const tableRect = table.getBoundingClientRect();
    const wrapRect = (table.closest(".tableWrapper") ?? table).getBoundingClientRect();
    const right = Math.min(tableRect.right, wrapRect.right - (wrapRect === tableRect ? 0 : GUTTER * scale));
    const t = toBox(Math.max(tableRect.left, wrapRect.left), tableRect.top, right, tableRect.bottom);

    let column: Handle | null = null;
    let row: Handle | null = null;
    const cellPos = cell ? cellPosOfDom(editor, cell) : null;
    if (cell && cellPos !== null) {
      const head = table.rows[0]?.cells[cell.cellIndex];
      if (head) {
        const r = head.getBoundingClientRect();
        const c = toBox(r.left, r.top, r.right, r.bottom);
        column = { cellPos, box: { left: c.left + c.width / 2 - 9, top: c.top - 7, width: 18, height: 14 } };
      }
      const tr = cell.parentElement as HTMLTableRowElement | null;
      const first = tr?.cells[0];
      const headerRow = tr ? [...tr.cells].every((c) => c.tagName === "TH") : true;
      if (first && !headerRow) {
        const r = first.getBoundingClientRect();
        const c = toBox(r.left, r.top, r.right, r.bottom);
        row = { cellPos, box: { left: c.left - 7, top: c.top + c.height / 2 - 9, width: 14, height: 18 } };
      }
    }
    setLayout({
      frame: { left: shell.offsetLeft, top: shell.offsetTop, width: shell.offsetWidth, height: shell.offsetHeight },
      tablePos: tableInfo.tablePos,
      addColumn: { left: t.left + t.width + 6, top: t.top, width: 20, height: t.height },
      addRow: { left: t.left, top: t.top + t.height + 4, width: t.width, height: 18 },
      column,
      row,
    });
  }, [editor, shell, editable]);

  const schedule = useCallback(() => {
    if (frame.current === null) frame.current = requestAnimationFrame(measure);
  }, [measure]);
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  useEffect(() => {
    if (!editor || !shell || !editable) return;
    const dom = viewDom(editor);
    const onMove = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target || overlay.current?.contains(target)) return;
      const table = dom?.contains(target) ? (target.closest("table") as HTMLTableElement | null) : null;
      const cell = table ? (target.closest("td, th") as HTMLTableCellElement | null) : null;
      if (table === hover.current.table && cell === hover.current.cell) return;
      if (!table && menuOpen.current) return;
      hover.current = { table, cell: cell ?? hover.current.cell };
      if (!table) hover.current.cell = null;
      schedule();
    };
    const onLeave = (event: MouseEvent) => {
      const to = event.relatedTarget as Node | null;
      if (menuOpen.current || (to && (shell.contains(to) || overlay.current?.contains(to)))) return;
      hover.current = { table: null, cell: null };
      schedule();
    };
    shell.addEventListener("mousemove", onMove);
    shell.addEventListener("mouseleave", onLeave);
    dom?.addEventListener("scroll", schedule, true);
    editor.on("transaction", schedule);
    editor.on("focus", schedule);
    editor.on("blur", schedule);
    leaveRef.current = onLeave;
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (dom) resize?.observe(dom);
    resize?.observe(shell);
    schedule();
    return () => {
      shell.removeEventListener("mousemove", onMove);
      shell.removeEventListener("mouseleave", onLeave);
      leaveRef.current = null;
      dom?.removeEventListener("scroll", schedule, true);
      editor.off("transaction", schedule);
      editor.off("focus", schedule);
      editor.off("blur", schedule);
      resize?.disconnect();
    };
  }, [editor, shell, editable, schedule]);

  const closeMenu = useCallback(() => setMenu(null), []);
  if (!editor || !shell || !editable || !layout) return null;

  const openMenu = (kind: NoteTableMenuKind, cellPos: number, anchor: HTMLElement) =>
    setMenu((open) => (open && open.anchor === anchor && open.kind === kind ? null : { kind, cellPos, anchor }));

  return (
    <div ref={overlay} className="canvas-note-table-controls nodrag" style={boxStyle(layout.frame)} onMouseLeave={(event) => leaveRef.current?.(event.nativeEvent)}>
      <button
        type="button"
        className="canvas-note-table-add is-column"
        style={boxStyle(layout.addColumn)}
        aria-label="Add column"
        title="Add column"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => appendNoteTableColumn(editor, layout.tablePos)}
      >
        <Plus size={13} aria-hidden />
      </button>
      <button
        type="button"
        className="canvas-note-table-add is-row"
        style={boxStyle(layout.addRow)}
        aria-label="Add row"
        title="Add row"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => appendNoteTableRow(editor, layout.tablePos)}
      >
        <Plus size={13} aria-hidden />
      </button>
      {(["column", "row"] as const).map((kind) => {
        const handle = layout[kind];
        if (!handle) return null;
        return (
          <button
            key={kind}
            type="button"
            className={`canvas-note-table-handle is-${kind}`}
            style={boxStyle(handle.box)}
            aria-label={kind === "column" ? "Column actions" : "Row actions"}
            aria-haspopup="menu"
            aria-expanded={menu?.kind === kind}
            onMouseDown={(event) => {
              event.preventDefault();
              openMenu(kind, handle.cellPos, event.currentTarget);
            }}
          >
            <Ellipsis size={12} aria-hidden />
          </button>
        );
      })}
      {menu && <NoteTableMenu editor={editor} kind={menu.kind} cellPos={menu.cellPos} anchor={menu.anchor} onClose={closeMenu} />}
    </div>
  );
}
