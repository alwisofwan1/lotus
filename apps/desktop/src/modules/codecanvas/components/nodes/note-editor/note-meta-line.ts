import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/**
 * The quiet line under a note's title (mockups/note-dia-table.html): a "Note" tag, then the
 * edited time, checklist progress and the linked agent, each only when it has something to say.
 * It replaces the footer under the page, so the facts about a note sit next to its name.
 *
 * It is a ProseMirror widget, not document content: it never reaches the Markdown, the caret
 * skips it, and it moves with the title as the user types.
 */
export interface NoteMetaParts {
  edited?: string | null;
  progress?: { done: number; total: number };
  linked?: { kind: "agent" | "terminal"; name: string } | null;
}

const metaKey = new PluginKey<NoteMetaParts | null>("noteMetaLine");

function metaTexts(meta: NoteMetaParts): string[] {
  const texts: string[] = [];
  if (meta.edited) texts.push(meta.edited);
  if (meta.progress && meta.progress.total > 0) texts.push(`${meta.progress.done} of ${meta.progress.total} done`);
  if (meta.linked) texts.push(`Linked to ${meta.linked.name}`);
  return texts;
}

function renderMeta(meta: NoteMetaParts): HTMLElement {
  const root = document.createElement("div");
  root.className = "canvas-note-meta";
  root.contentEditable = "false";
  const tag = document.createElement("span");
  tag.className = "cnm-tag";
  tag.textContent = "Note";
  root.append(tag);
  metaTexts(meta).forEach((text, i) => {
    if (i > 0) {
      const dot = document.createElement("span");
      dot.className = "cnm-dot";
      dot.setAttribute("aria-hidden", "true");
      dot.textContent = "·";
      root.append(dot);
    }
    const part = document.createElement("span");
    part.textContent = text;
    if (meta.progress && text.endsWith(" done")) {
      part.className = "cnm-progress";
      if (meta.progress.done === meta.progress.total) part.dataset.complete = "true";
    }
    root.append(part);
  });
  return root;
}

export const NoteMetaLine = Extension.create({
  name: "noteMetaLine",
  addProseMirrorPlugins() {
    return [
      new Plugin<NoteMetaParts | null>({
        key: metaKey,
        state: {
          init: () => null,
          apply: (tr, value) => {
            const next = tr.getMeta(metaKey) as NoteMetaParts | null | undefined;
            return next === undefined ? value : next;
          },
        },
        props: {
          decorations(state) {
            const meta = metaKey.getState(state);
            const title = state.doc.firstChild;
            // Only a page with a title gets the line; it sits right under that first block.
            if (!meta || !title || title.type.name !== "heading") return DecorationSet.empty;
            const key = JSON.stringify(meta);
            return DecorationSet.create(state.doc, [
              Decoration.widget(title.nodeSize, () => renderMeta(meta), { key, side: -1, ignoreSelection: true }),
            ]);
          },
        },
      }),
    ];
  },
});

/** Shows (or, with null, hides) the meta line. Not an edit: no history entry, no save. */
export function setNoteMetaLine(editor: Editor, meta: NoteMetaParts | null): void {
  const tr = editor.state.tr.setMeta(metaKey, meta).setMeta("addToHistory", false);
  editor.view.dispatch(tr);
}
