import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { htmlToMarkdown, markdownToHtml, tiptapJsonToMarkdown } from "../note-markdown-codec";
import { noteTableExtensions } from "../../components/nodes/note-editor/note-table";

const editors: Editor[] = [];
afterEach(() => { while (editors.length) editors.pop()?.destroy(); });

/** The same schema the note editor uses, minus the UI-only extensions. */
function editorFor(markdown: string): Editor {
  const editor = new Editor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2] }, blockquote: false, code: false, codeBlock: false, hardBreak: false, horizontalRule: false, link: false, orderedList: false, strike: false, underline: false }),
      TaskList,
      TaskItem.configure({ nested: false }),
      ...noteTableExtensions(),
    ],
    content: markdownToHtml(markdown),
  });
  editors.push(editor);
  return editor;
}

/** Markdown → editor → Markdown, the path every saved note takes. */
const roundTrip = (markdown: string) => tiptapJsonToMarkdown(editorFor(markdown).getJSON());

describe("note codec — GFM pipe tables", () => {
  it("renders a pipe table as a header row plus body rows", () => {
    const html = markdownToHtml("| Feature | Status |\n| --- | --- |\n| Voice | Done |");
    expect(html).toBe("<table><tbody><tr><th><p>Feature</p></th><th><p>Status</p></th></tr><tr><td><p>Voice</p></td><td><p>Done</p></td></tr></tbody></table>");
  });

  it.each([
    ["plain", "| Feature | Status | Owner |\n| --- | --- | --- |\n| Voice | Done | Acme |\n| Tables | In review | Orbit |"],
    ["empty cells", "| A | B |\n| --- | --- |\n|  | x |\n|  |  |"],
    ["bold and italic in cells", "| **Name** | Note |\n| --- | --- |\n| *soft* | mixed **bold** text |"],
    ["an escaped pipe in a cell", "| Expr | Meaning |\n| --- | --- |\n| a \\| b | either |"],
    ["a backslash before a pipe", "| Path |\n| --- |\n| C:\\\\ |"],
    ["an escaped star", "| Glob |\n| --- |\n| \\*.ts |"],
    ["a header-only table", "| Only | Header |\n| --- | --- |"],
    ["text around the table", "# Plan\n\nBefore\n\n| A |\n| --- |\n| 1 |\n\nAfter"],
  ])("round-trips %s byte-identical", (_label, markdown) => {
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("keeps a literal pipe typed into a cell", () => {
    const editor = editorFor("| A |\n| --- |\n| x |");
    editor.commands.setTextSelection(editor.state.doc.content.size - 3);
    editor.commands.insertContent("|y");
    const markdown = tiptapJsonToMarkdown(editor.getJSON());
    expect(markdown).toBe("| A |\n| --- |\n| x\\|y |");
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("normalises loose GFM (no outer pipes on body rows, alignment colons, short rows)", () => {
    expect(roundTrip("| A | B |\n|:---|---:|\n| 1\n| 2 | 3 | extra")).toBe("| A | B |\n| --- | --- |\n| 1 |  |\n| 2 | 3 |");
  });

  it("writes a table whose header row was toggled off with its first row as the header", () => {
    const editor = editorFor("| A | B |\n| --- | --- |\n| 1 | 2 |");
    editor.commands.setTextSelection(4);
    editor.commands.toggleHeaderRow();
    const json = editor.getJSON() as { content?: { content?: { content?: { type?: string }[] }[] }[] };
    expect(json.content?.[0].content?.[0].content?.[0].type).toBe("tableCell");
    expect(tiptapJsonToMarkdown(editor.getJSON())).toBe("| A | B |\n| --- | --- |\n| 1 | 2 |");
  });

  it("does not persist column widths", () => {
    const editor = editorFor("| A | B |\n| --- | --- |\n| 1 | 2 |");
    editor.commands.setTextSelection(4);
    editor.commands.setCellAttribute("colwidth", [240]);
    expect(tiptapJsonToMarkdown(editor.getJSON())).toBe("| A | B |\n| --- | --- |\n| 1 | 2 |");
  });

  it("keeps a copied note table a table when it is pasted back", async () => {
    const markdown = "| A | B |\n| --- | --- |\n| **x** | y \\| z |\n|  | w |";
    await expect(htmlToMarkdown(editorFor(markdown).getHTML())).resolves.toBe(markdown);
  });
});

describe("note codec — notes without tables are unchanged", () => {
  it.each([
    // The serializer's canonical form: one blank line between every block, list items included.
    "# Title\n\nMake **bold** and *soft*\n\n- one\n\n- two\n\n- [x] Done\n\n- [ ] Open",
    "Text with a \\* star and a C:\\\\ path",
    "a | b | c",
    "| not a table without a separator row",
    "\\- not a list",
  ])("round-trips %j byte-identical", (markdown) => {
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it("leaves a pipe line followed by a blank line and a dash line as paragraphs", () => {
    expect(markdownToHtml("| a |\n\n| --- |")).toBe("<p>| a |</p><p>| --- |</p>");
  });
});
