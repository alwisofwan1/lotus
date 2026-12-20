import type { Editor } from "@tiptap/core";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TableMap, columnResizing, tableEditing } from "@tiptap/pm/tables";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";

/** Class on the cell that holds the caret — the focused-cell ring (note-table.css). */
export const CARET_CELL_CLASS = "canvas-note-table-caret-cell";

const caretCellKey = new PluginKey("noteTableCaretCell");

function isCellRole(node: PMNode): boolean {
  const role = node.type.spec.tableRole;
  return role === "cell" || role === "header_cell";
}

/** Doc position just BEFORE the cell around `pos`, or null outside a table. */
export function cellPosAround(state: EditorState, pos: number): number | null {
  const $pos = state.doc.resolve(Math.max(0, Math.min(pos, state.doc.content.size)));
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    if (isCellRole($pos.node(depth))) return $pos.before(depth);
  }
  return null;
}

/** Marks the caret's cell, so the focused cell gets an accent ring without a DOM walk. */
function caretCellPlugin() {
  return new Plugin({
    key: caretCellKey,
    props: {
      decorations(state) {
        const cellPos = cellPosAround(state, state.selection.from);
        if (cellPos === null || cellPosAround(state, state.selection.to) !== cellPos) return null;
        const cell = state.doc.nodeAt(cellPos);
        if (!cell) return null;
        return DecorationSet.create(state.doc, [Decoration.node(cellPos, cellPos + cell.nodeSize, { class: CARET_CELL_CLASS })]);
      },
    },
  });
}

/**
 * The stock Table only installs column resizing when the editor is editable AT CREATION. A note is
 * created in read mode and switched to edit later, so that check would leave edit mode with no
 * resize handle. prosemirror-tables already ignores the mouse while `view.editable` is false, so
 * the plugin is always installed here and the read-only guard is left to it.
 */
const NoteTable = Table.extend({
  addProseMirrorPlugins() {
    const { resizable, handleWidth, cellMinWidth, View, lastColumnResizable, allowTableNodeSelection } = this.options;
    return [
      ...(resizable ? [columnResizing({ handleWidth, cellMinWidth, defaultCellMinWidth: cellMinWidth, View, lastColumnResizable })] : []),
      tableEditing({ allowTableNodeSelection }),
      caretCellPlugin(),
    ];
  },
  // The resizing plugin supplies the TableView node view itself; an extension-level node view
  // would take precedence over it and switch resizing off.
  addNodeView() {
    return this.options.resizable ? null : (this.parent?.() ?? null);
  },
});

/** The table extensions of a canvas note: header row, resizable columns, Tab between cells. */
export function noteTableExtensions() {
  return [
    NoteTable.configure({ resizable: true, cellMinWidth: 60, handleWidth: 6 }),
    TableRow,
    TableHeader,
    TableCell,
  ];
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.floor(value) || min));

/**
 * Inserts a table at the caret. `rows` counts every row INCLUDING the header row (so 3 × 3 is a
 * header plus two body rows), clamped to 1–20 rows and 1–12 columns. Returns false when the caret
 * cannot hold a table.
 */
export function insertNoteTable(editor: Editor, { rows, cols }: { rows: number; cols: number }): boolean {
  return editor.chain().focus().insertTable({ rows: clamp(rows, 1, 20), cols: clamp(cols, 1, 12), withHeaderRow: true }).run();
}

export type NoteTableAction =
  | "insertColumnLeft"
  | "insertColumnRight"
  | "insertRowAbove"
  | "insertRowBelow"
  | "duplicateRow"
  | "sortColumnAsc"
  | "toggleHeaderRow"
  | "deleteColumn"
  | "deleteRow";

/** Where a cell sits in its table — enough for the menu to know what it may offer. */
export interface NoteTableCellInfo {
  tablePos: number;
  row: number;
  col: number;
  rows: number;
  cols: number;
  /** Every cell of this cell's row is a header cell. */
  inHeaderRow: boolean;
}

export function noteTableCellInfo(state: EditorState, cellPos: number): NoteTableCellInfo | null {
  const cell = state.doc.nodeAt(cellPos);
  if (!cell || !isCellRole(cell)) return null;
  const $cell = state.doc.resolve(cellPos);
  const table = $cell.node(-1);
  const map = TableMap.get(table);
  const rect = map.findCell(cellPos - $cell.start(-1));
  const row = $cell.parent;
  let inHeaderRow = row.childCount > 0;
  row.forEach((child) => { if (child.type.spec.tableRole !== "header_cell") inHeaderRow = false; });
  return { tablePos: $cell.before(-1), row: rect.top, col: rect.left, rows: map.height, cols: map.width, inHeaderRow };
}

/** False for an action that would leave no table: the last column or the last row. */
export function canRunNoteTableAction(state: EditorState, cellPos: number, action: NoteTableAction): boolean {
  const info = noteTableCellInfo(state, cellPos);
  if (!info) return false;
  if (action === "deleteColumn") return info.cols > 1;
  if (action === "deleteRow") return info.rows > 1;
  return true;
}

function headerCellsToBody(row: PMNode): PMNode {
  const cellType = row.type.schema.nodes.tableCell;
  const cells: PMNode[] = [];
  row.forEach((cell) => cells.push(cell.type.spec.tableRole === "header_cell" ? cellType.create(cell.attrs, cell.content) : cell));
  return row.type.create(row.attrs, cells);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Body rows sorted A→Z on one column, empty cells last; header rows stay on top. */
function sortedTableContent(table: PMNode, col: number): Fragment | null {
  const map = TableMap.get(table);
  let spans = false;
  table.descendants((node) => {
    if (isCellRole(node) && (node.attrs.rowspan > 1 || node.attrs.colspan > 1)) spans = true;
    return !isCellRole(node);
  });
  if (spans) return null;
  const rows: PMNode[] = [];
  table.forEach((row) => rows.push(row));
  const isHeader = (row: PMNode) => {
    let all = row.childCount > 0;
    row.forEach((cell) => { if (cell.type.spec.tableRole !== "header_cell") all = false; });
    return all;
  };
  let lead = 0;
  while (lead < rows.length && isHeader(rows[lead])) lead += 1;
  const keyOf = (rowIndex: number) => table.nodeAt(map.map[rowIndex * map.width + col])?.textContent.trim() ?? "";
  const body = rows.slice(lead).map((row, i) => ({ row, key: keyOf(lead + i) }));
  body.sort((a, b) => (a.key === "" ? 1 : 0) - (b.key === "" ? 1 : 0) || collator.compare(a.key, b.key));
  return Fragment.fromArray([...rows.slice(0, lead), ...body.map((entry) => entry.row)]);
}

/**
 * Runs one menu action on the cell at `cellPos` (the position just before the cell). The caret is
 * moved into that cell first, because every table command acts on the selection.
 */
export function runNoteTableAction(editor: Editor, cellPos: number, action: NoteTableAction): boolean {
  if (!canRunNoteTableAction(editor.state, cellPos, action)) return false;
  const chain = editor.chain().focus().command(({ tr }) => {
    tr.setSelection(TextSelection.near(tr.doc.resolve(cellPos + 1)));
    return true;
  });
  switch (action) {
    case "insertColumnLeft": return chain.addColumnBefore().run();
    case "insertColumnRight": return chain.addColumnAfter().run();
    case "insertRowAbove": return chain.addRowBefore().run();
    case "insertRowBelow": return chain.addRowAfter().run();
    case "toggleHeaderRow": return chain.toggleHeaderRow().run();
    case "deleteColumn": return chain.deleteColumn().run();
    case "deleteRow": return chain.deleteRow().run();
    case "duplicateRow":
      return chain.command(({ tr }) => {
        const $cell = tr.doc.resolve(cellPos);
        const copy = headerCellsToBody($cell.parent);
        const at = $cell.after();
        tr.insert(at, copy);
        tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2)));
        return true;
      }).run();
    case "sortColumnAsc":
      return chain.command(({ tr }) => {
        const info = noteTableCellInfo(editor.state, cellPos);
        const table = info ? tr.doc.nodeAt(info.tablePos) : null;
        const content = info && table ? sortedTableContent(table, info.col) : null;
        if (!info || !table || !content) return false;
        tr.replaceWith(info.tablePos + 1, info.tablePos + table.nodeSize - 1, content);
        return true;
      }).run();
  }
}

/** The "+" strip at a table's right edge: a new last column. */
export function appendNoteTableColumn(editor: Editor, tablePos: number): boolean {
  const table = editor.state.doc.nodeAt(tablePos);
  if (!table) return false;
  const map = TableMap.get(table);
  return runNoteTableAction(editor, tablePos + 1 + map.map[map.width - 1], "insertColumnRight");
}

/** The "+" strip under a table: a new last row. */
export function appendNoteTableRow(editor: Editor, tablePos: number): boolean {
  const table = editor.state.doc.nodeAt(tablePos);
  if (!table) return false;
  const map = TableMap.get(table);
  return runNoteTableAction(editor, tablePos + 1 + map.map[map.map.length - 1], "insertRowBelow");
}
