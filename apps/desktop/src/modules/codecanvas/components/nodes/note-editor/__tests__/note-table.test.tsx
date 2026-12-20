import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { markdownToHtml, tiptapJsonToMarkdown } from "../../../../services/note-markdown-codec";
import { canRunNoteTableAction, insertNoteTable, noteTableExtensions, runNoteTableAction, type NoteTableAction } from "../note-table";
import { RichMarkdownNoteEditor } from "../../RichMarkdownNoteEditor";

vi.mock("@/lib/tauri/codecanvas", () => ({
  codecanvasReadNoteAsset: vi.fn(),
  codecanvasSaveNoteAsset: vi.fn(),
}));

const editors: Editor[] = [];
afterEach(() => { while (editors.length) editors.pop()?.destroy(); });

function editorFor(markdown: string): Editor {
  const editor = new Editor({
    extensions: [StarterKit.configure({ heading: { levels: [1, 2] } }), ...noteTableExtensions()],
    content: markdown ? markdownToHtml(markdown) : "<p></p>",
  });
  editors.push(editor);
  return editor;
}

const md = (editor: Editor) => tiptapJsonToMarkdown(editor.getJSON());

/** Position just before the cell at (row, col) of the first table. */
function cellPos(editor: Editor, row: number, col: number): number {
  let found = -1;
  let r = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0) return false;
    if (node.type.name === "tableRow") { r += 1; return r === row; }
    if (r === row && (node.type.name === "tableCell" || node.type.name === "tableHeader")) {
      if (col === 0) found = pos;
      col -= 1;
      return false;
    }
    return true;
  });
  return found;
}

const SAMPLE = "| Name | Status |\n| --- | --- |\n| beta | Done |\n| Alpha | Open |\n|  | Later |";

describe("insertNoteTable", () => {
  it("inserts a table with a header row; rows count the header row", () => {
    const editor = editorFor("");
    expect(insertNoteTable(editor, { rows: 3, cols: 3 })).toBe(true);
    expect(md(editor)).toBe("|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
    expect(editor.state.doc.firstChild?.firstChild?.firstChild?.type.name).toBe("tableHeader");
  });

  it("clamps silly sizes", () => {
    const editor = editorFor("");
    insertNoteTable(editor, { rows: 0, cols: 99 });
    const table = editor.state.doc.firstChild;
    expect(table?.childCount).toBe(1);
    expect(table?.firstChild?.childCount).toBe(12);
  });

  it("Tab moves between cells and Tab in the last cell adds a row", () => {
    const editor = editorFor("| A | B |\n| --- | --- |\n| 1 | 2 |");
    editor.commands.setTextSelection(cellPos(editor, 1, 1) + 2);
    expect(editor.commands.keyboardShortcut("Tab")).toBe(true);
    expect(editor.state.doc.firstChild?.childCount).toBe(3);
    editor.commands.keyboardShortcut("Shift-Tab");
    expect(editor.state.selection.$from.parent.textContent).toBe("2");
  });
});

describe("runNoteTableAction", () => {
  it.each<[NoteTableAction, number, number, string]>([
    ["insertColumnLeft", 1, 1, "| Name |  | Status |\n| --- | --- | --- |\n| beta |  | Done |\n| Alpha |  | Open |\n|  |  | Later |"],
    ["insertColumnRight", 1, 1, "| Name | Status |  |\n| --- | --- | --- |\n| beta | Done |  |\n| Alpha | Open |  |\n|  | Later |  |"],
    ["insertRowAbove", 2, 0, "| Name | Status |\n| --- | --- |\n| beta | Done |\n|  |  |\n| Alpha | Open |\n|  | Later |"],
    ["insertRowBelow", 2, 0, "| Name | Status |\n| --- | --- |\n| beta | Done |\n| Alpha | Open |\n|  |  |\n|  | Later |"],
    ["duplicateRow", 1, 0, "| Name | Status |\n| --- | --- |\n| beta | Done |\n| beta | Done |\n| Alpha | Open |\n|  | Later |"],
    ["sortColumnAsc", 1, 0, "| Name | Status |\n| --- | --- |\n| Alpha | Open |\n| beta | Done |\n|  | Later |"],
    ["deleteColumn", 1, 0, "| Status |\n| --- |\n| Done |\n| Open |\n| Later |"],
    ["deleteRow", 2, 1, "| Name | Status |\n| --- | --- |\n| beta | Done |\n|  | Later |"],
  ])("%s", (action, row, col, expected) => {
    const editor = editorFor(SAMPLE);
    expect(runNoteTableAction(editor, cellPos(editor, row, col), action)).toBe(true);
    expect(md(editor)).toBe(expected);
  });

  it("toggles the header row off and on", () => {
    const editor = editorFor(SAMPLE);
    runNoteTableAction(editor, cellPos(editor, 1, 0), "toggleHeaderRow");
    expect(editor.state.doc.firstChild?.firstChild?.firstChild?.type.name).toBe("tableCell");
    runNoteTableAction(editor, cellPos(editor, 1, 0), "toggleHeaderRow");
    expect(editor.state.doc.firstChild?.firstChild?.firstChild?.type.name).toBe("tableHeader");
  });

  it("will not delete the last column or the last row", () => {
    const editor = editorFor("| Only |\n| --- |");
    expect(canRunNoteTableAction(editor.state, cellPos(editor, 0, 0), "deleteColumn")).toBe(false);
    expect(canRunNoteTableAction(editor.state, cellPos(editor, 0, 0), "deleteRow")).toBe(false);
    expect(runNoteTableAction(editor, cellPos(editor, 0, 0), "deleteRow")).toBe(false);
    expect(md(editor)).toBe("| Only |\n| --- |");
  });
});

describe("NoteTableControls in the note editor", () => {
  beforeEach(() => { document.elementFromPoint = vi.fn(() => document.body); });

  it("adds a row from the bottom strip in edit mode and saves it", async () => {
    const onChange = vi.fn();
    render(<RichMarkdownNoteEditor content={"| A |\n| --- |\n| 1 |"} editable onChange={onChange} />);
    const cell = await screen.findByText("1");
    fireEvent.mouseMove(cell);
    fireEvent.click(await screen.findByRole("button", { name: "Add row" }));
    fireEvent.blur(screen.getByRole("textbox", { name: "Note content" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("| A |\n| --- |\n| 1 |\n|  |"));
  });

  it("opens the row menu from the handle and duplicates the row", async () => {
    const onChange = vi.fn();
    render(<RichMarkdownNoteEditor content={"| A |\n| --- |\n| 1 |"} editable onChange={onChange} />);
    fireEvent.mouseMove(await screen.findByText("1"));
    fireEvent.mouseDown(await screen.findByRole("button", { name: "Row actions" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate row" }));
    fireEvent.blur(screen.getByRole("textbox", { name: "Note content" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("| A |\n| --- |\n| 1 |\n| 1 |"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("draws no controls in read mode", async () => {
    render(<RichMarkdownNoteEditor content={"| A |\n| --- |\n| 1 |"} editable={false} onChange={vi.fn()} />);
    fireEvent.mouseMove(await screen.findByText("1"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("button", { name: "Add row" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Row actions" })).not.toBeInTheDocument();
  });
});
