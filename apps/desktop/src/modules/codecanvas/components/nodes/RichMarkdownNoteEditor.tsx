"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { htmlToMarkdown, markdownToHtml, tiptapJsonToMarkdown } from "../../services/note-markdown-codec";
import { noteSelectionRegistry } from "../../services/voice/note-selection-registry";
import { dataUrlToNoteAssetUri, imageFileToNoteAssetUri } from "../../services/note-assets";
import { NoteImage } from "./note-editor/NoteImageView";
import { NoteBubbleMenu } from "./note-editor/NoteBubbleMenu";
import { SlashCommand } from "./note-editor/note-slash-command";
import { noteTableExtensions } from "./note-editor/note-table";
import { NoteTableControls } from "./note-editor/NoteTableControls";
import { NoteMetaLine, setNoteMetaLine, type NoteMetaParts } from "./note-editor/note-meta-line";

interface Props {
  content: string;
  /** React Flow node id — keys the note-selection bridge for voice selected-text transforms. */
  nodeId?: string;
  projectId?: string | null;
  /** Read ⇄ edit. The node owns the mode; Tiptap owns editability. Defaults to editable. */
  editable?: boolean;
  /** Allowed to take the caret on the very first mount (a note created a moment ago). */
  autoFocus?: boolean;
  /** The quiet line under the title: tag, edited time, progress, linked agent. */
  meta?: NoteMetaParts;
  /** The editor and its image insert, for the header tools; null when the editor goes away. */
  onReady?: (handle: NoteEditorHandle | null) => void;
  /** Called each time a change is actually written (the header's quiet "Saved" tick). */
  onSaved?: () => void;
  onChange: (markdown: string) => void;
}

export interface NoteEditorHandle {
  editor: Editor;
  /** Stores the file in the project's note assets and embeds it at the caret. */
  insertImage: (file: File) => Promise<boolean>;
}

const DEBOUNCE_MS = 300;
/** Typing without a pause still saves this often, so a long burst is never only in memory. */
const MAX_WAIT_MS = 2000;

/**
 * An empty note starts as an empty title (H1) plus an empty line, so the caret lands in the title
 * and "Untitled" shows there (ADR-0046). The first line IS the note's name everywhere else.
 */
const EMPTY_NOTE_HTML = "<h1></h1><p></p>";

/**
 * The codec writes an empty heading as "# ". Saving that would give an untouched note content
 * ("#") — it would reopen in read mode with a stray hash — so an empty leading title is dropped.
 */
function withoutEmptyLeadingHeading(markdown: string): string {
  return markdown.replace(/^#{1,6}[ \t]*(?:\n+|$)/, "");
}

function initialHtml(content: string): string {
  return content.trim() ? markdownToHtml(content) : EMPTY_NOTE_HTML;
}

/**
 * Per-node placeholder. The title says "Untitled"; the line under it explains the note; any other
 * empty line the caret is on gets the short slash hint. Everything else stays blank.
 */
function notePlaceholder({ editor, node, pos, hasAnchor }: { editor: Editor; node: { type: { name: string }; childCount: number }; pos: number; hasAnchor: boolean }): string {
  if (pos === 0 && node.type.name === "heading") return "Untitled";
  if (node.type.name !== "paragraph") return "";
  const doc = editor.state.doc;
  const titleSize = doc.firstChild?.type.name === "heading" ? doc.firstChild.nodeSize : -1;
  if (pos === titleSize && doc.childCount === 2) return "Start writing, or press / for blocks";
  return hasAnchor ? "Press / for blocks" : "";
}

/**
 * True when the user is mid-keystroke somewhere else — the NL command bar, a rename field, another
 * note. Entering edit mode must never yank the caret out from under them.
 */
function typingElsewhere(): boolean {
  if (typeof document === "undefined") return false;
  const active = document.activeElement as HTMLElement | null;
  if (!active || active === document.body) return false;
  return active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable === true;
}

/** Writes the note when it changed; true when something was written. */
function commit(editor: Editor, onChange: (markdown: string) => void, last: { current: string }): boolean {
  const markdown = withoutEmptyLeadingHeading(tiptapJsonToMarkdown(editor.getJSON()));
  if (markdown === last.current) return false;
  last.current = markdown;
  onChange(markdown);
  return true;
}

function firstImage(files: FileList | File[]): File | null {
  return [...files].find((file) => file.type.startsWith("image/")) ?? null;
}

function nonImageFileLabels(files: FileList | File[]): string[] {
  return [...files].filter((file) => !file.type.startsWith("image/")).map((file) => file.name).filter(Boolean);
}

export function RichMarkdownNoteEditor({ content, nodeId, projectId, editable = true, autoFocus, meta, onReady, onSaved, onChange }: Props) {
  const lastCommitted = useRef(content);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const [draggingImage, setDraggingImage] = useState(false);
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  const onSavedRef = useRef(onSaved);
  useEffect(() => { onSavedRef.current = onSaved; }, [onSaved]);
  // When the oldest unsaved change was made; null while everything is written.
  const pendingSince = useRef<number | null>(null);
  // Every save point goes through here.
  const commitNow = useCallback((editor: Editor) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    pendingSince.current = null;
    if (commit(editor, onChangeRef.current, lastCommitted)) onSavedRef.current?.();
  }, []);
  // Debounced auto-save: 300ms after typing pauses, and at least every 2s while it does not.
  const scheduleCommit = useCallback((editor: Editor) => {
    if (timer.current) clearTimeout(timer.current);
    const now = Date.now();
    pendingSince.current ??= now;
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, pendingSince.current + MAX_WAIT_MS - now));
    timer.current = setTimeout(() => commitNow(editor), wait);
  }, [commitNow]);

  const editor = useEditor({
    immediatelyRender: false,
    editable,
    extensions: [
      // v1 toolbar contract is Bold, Italic, H1, H2, bullet list, checklist, image embed
      // (codecanvas-rich-markdown-note/plan.md decision #10). StarterKit otherwise keeps blockquote,
      // code, codeBlock, hardBreak, horizontalRule, link, orderedList, strike and underline switched
      // on by default — input rules and all — which the codec (note-markdown-codec.ts) has no
      // serializer for, so typing them was silently flattened on the next save. Disable exactly the
      // extensions the codec can't round-trip; S2-S4 re-enable them one at a time once it can.
      StarterKit.configure({
        heading: { levels: [1, 2] },
        blockquote: false,
        code: false,
        codeBlock: false,
        hardBreak: false,
        horizontalRule: false,
        link: false,
        orderedList: false,
        strike: false,
        underline: false,
      }),
      NoteImage,
      NoteMetaLine,
      TaskList.configure({ HTMLAttributes: { class: "canvas-note-task-list" } }),
      TaskItem.configure({
        nested: false,
        HTMLAttributes: { class: "canvas-note-task-item" },
        // Ticking a box is reading, not editing: returning true lets the checkbox commit while the
        // editor is read-only, which is what makes read mode the DEFAULT mode instead of a dead end.
        onReadOnlyChecked: () => true,
      }),
      // GFM tables (note-markdown-table.ts): header row, resizable columns (widths are not saved),
      // Tab / Shift-Tab between cells, Tab in the last cell adds a row.
      ...noteTableExtensions(),
      // Read mode is the default and Tiptap is not editable there, so the stock "only when
      // editable" rule left an empty note with no title at all — just its meta line.
      Placeholder.configure({ placeholder: notePlaceholder, showOnlyCurrent: false, showOnlyWhenEditable: false }),
      SlashCommand,
    ],
    content: initialHtml(content),
    editorProps: {
      attributes: {
        class: "canvas-note-editor",
        role: "textbox",
        "aria-label": "Note content",
        "aria-multiline": "true",
      },
      handlePaste: (_view, event) => {
        const active = editorRef.current;
        if (!active) return false;
        const clipboardData = event.clipboardData;
        if (!clipboardData) return false;
        const image = firstImage(clipboardData.files);
        if (image && projectId) {
          event.preventDefault();
          void imageFileToNoteAssetUri(projectId, image).then((src) => {
            active.chain().focus().setImage({ src, alt: image.name || "image" }).run();
            commitNow(active);
          });
          return true;
        }
        const html = clipboardData.getData("text/html");
        if (!html.trim()) return false;
        event.preventDefault();
        void htmlToMarkdown(html, {
          resolveDataImage: projectId ? ({ dataUrl, alt }) => dataUrlToNoteAssetUri(projectId, dataUrl, `${alt || "pasted-image"}.png`) : undefined,
        }).then((markdown) => {
          if (!markdown) return;
          active.chain().focus().insertContent(markdownToHtml(markdown)).run();
          commitNow(active);
        });
        return true;
      },
    },
    onUpdate: ({ editor }) => scheduleCommit(editor),
  });

  useEffect(() => { editorRef.current = editor; }, [editor]);

  // Mode plumbing. Entering edit takes the caret so the pill/double-click lands the user on the
  // text directly; on the FIRST run only a just-spawned note may (autoFocus), because a snapshot
  // restore mounts every note at once. Leaving edit flushes the pending debounce so the mode swap
  // is also the save point.
  const wasEditable = useRef<boolean | null>(null);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const firstRun = wasEditable.current === null;
    wasEditable.current = editable;
    editor.setEditable(editable);
    if (editable) {
      if ((!firstRun || autoFocus) && !typingElsewhere()) editor.commands.focus();
      return;
    }
    if (!firstRun) commitNow(editor);
  }, [editor, editable, autoFocus, commitNow]);

  // Register a selection handle so the NL command bar can read + rewrite the current selection for a
  // voice/typed selected-text transform (ADR-0034, Option D). The selection persists in ProseMirror
  // state even after the editor blurs (e.g. when the user clicks the command bar), so it stays valid.
  useEffect(() => {
    if (!editor || !nodeId) return;
    return noteSelectionRegistry.register(nodeId, {
      getSelectedText: () => {
        if (editor.isDestroyed) return "";
        const { from, to } = editor.state.selection;
        return from === to ? "" : editor.state.doc.textBetween(from, to, "\n");
      },
      replaceSelection: (markdown) => {
        if (editor.isDestroyed) return;
        const { from, to } = editor.state.selection;
        editor.chain().focus().insertContentAt({ from, to }, markdownToHtml(markdown)).run();
        commitNow(editor);
      },
    });
  }, [editor, nodeId, commitNow]);
  useEffect(() => {
    if (!editor || content === lastCommitted.current) return;
    const currentMarkdown = withoutEmptyLeadingHeading(tiptapJsonToMarkdown(editor.getJSON()));
    if (currentMarkdown === content) {
      lastCommitted.current = content;
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    lastCommitted.current = content;
    const nextHtml = initialHtml(content);
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || editor.isDestroyed) return;
      editor.commands.setContent(nextHtml, { emitUpdate: false });
    });
    return () => { cancelled = true; };
  }, [content, editor]);
  const flush = useCallback(() => { if (editor) commitNow(editor); }, [editor, commitNow]);
  const insertImage = useCallback(async (file: File) => {
    if (!editor || !projectId) return false;
    const src = await imageFileToNoteAssetUri(projectId, file);
    editor.chain().focus().setImage({ src, alt: file.name || "image" }).run();
    commitNow(editor);
    return true;
  }, [editor, projectId, commitNow]);
  const onDragOver = useCallback((event: React.DragEvent) => {
    if (!firstImage(event.dataTransfer.files)) return;
    event.preventDefault();
    setDraggingImage(true);
  }, []);
  const onDrop = useCallback((event: React.DragEvent) => {
    const image = firstImage(event.dataTransfer.files);
    setDraggingImage(false);
    if (image) {
      event.preventDefault();
      void insertImage(image);
      return;
    }
    const labels = nonImageFileLabels(event.dataTransfer.files);
    if (labels.length === 0 || !editor) return;
    event.preventDefault();
    editor.chain().focus().insertContent(labels.join("\n")).run();
    commitNow(editor);
  }, [editor, insertImage, commitNow]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); flush(); }, [flush]);
  useEffect(() => {
    if (editor && !editor.isDestroyed) setNoteMetaLine(editor, meta ?? null);
  }, [editor, meta]);
  useEffect(() => {
    if (!editor || !onReady) return;
    onReady({ editor, insertImage });
    return () => onReady(null);
  }, [editor, insertImage, onReady]);

  return (
    <>
      <NoteBubbleMenu editor={editor} />
      <EditorContent
        data-testid="rich-markdown-note-editor"
        className="canvas-note-editor-shell"
        editor={editor}
        onBlur={flush}
        onDragOver={onDragOver}
        onDragLeave={() => setDraggingImage(false)}
        onDrop={onDrop}
      />
      <NoteTableControls editor={editor} editable={editable} />
      {draggingImage && (
        <div className="canvas-note-drop-overlay nodrag" role="status">
          Drop image to embed
        </div>
      )}
    </>
  );
}
