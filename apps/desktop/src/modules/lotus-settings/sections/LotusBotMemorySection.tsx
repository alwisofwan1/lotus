"use client";
import { Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { IconTile } from "@/components/ui/status";
import { Toast } from "@/components/ui/toast";
import {
  joinNote,
  kb,
  MEMORY_INDEX_CAP,
  nearlyFull,
  noteAge,
  noteTitle,
  splitNote,
  type LotusBotMemory,
  type MemoryNote,
  type NoteParts,
} from "@/modules/chat/domain/lotusbot-memory";
import { deleteLotusBotNote, getLotusBotMemory, onChatRailChange, saveLotusBotNote } from "@/modules/chat/runtime/chat-runtime-client";
import { SettingRow, SettingsGroup } from "../components/SettingsGroup";

/** How long a deleted note can be taken back before it is really deleted. */
export const UNDO_MS = 5000;

/**
 * Settings › LotusBot › Memory (#386, mockups/lotusbot-profile-memory.html). A strip shows every note
 * as a block as wide as its size; each note is an ordinary settings row, so it reads like the rest of
 * Settings. Edit opens under the row; delete happens at once with five seconds to undo.
 */
export function LotusBotMemorySection({ capKb }: { capKb: number }) {
  const [memory, setMemory] = useState<LotusBotMemory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<NoteParts | null>(null);
  // The note's text the editor opened with; while the user has not typed, a newer text on disk replaces it.
  const [draftFrom, setDraftFrom] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [gone, setGone] = useState<MemoryNote | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goneRef = useRef<MemoryNote | null>(null);

  const read = useCallback(() => {
    getLotusBotMemory().then(setMemory, (e) => setError(String(e)));
  }, []);

  // LotusBot writes Memory during a turn; a turn's end moves the rail, so the list reads again then.
  useEffect(() => {
    read();
    const stop = onChatRailChange(read);
    window.addEventListener("focus", read);
    return () => {
      stop();
      window.removeEventListener("focus", read);
    };
  }, [read, capKb]);

  const commitDelete = useCallback(() => {
    const note = goneRef.current;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    goneRef.current = null;
    setGone(null);
    if (note) deleteLotusBotNote(note.name).then(setMemory, (e) => setError(String(e)));
  }, []);

  // Leaving Settings inside the undo window still deletes the note.
  useEffect(() => () => commitDelete(), [commitDelete]);

  // A delete (which also drops the note's index line) or a LotusBot write can change the open note
  // under the editor. An untouched editor follows it, so Save never writes back a stale text.
  const fresh = memory?.notes.find((n) => n.name === open)?.text;
  if (open && fresh !== undefined && draftFrom !== null && fresh !== draftFrom && !dirty) {
    setDraftFrom(fresh);
    setDraft(splitNote(fresh));
  }

  if (!memory) return error ? <p role="alert" className="ds-t-meta text-red-400">{error}</p> : null;

  const notes = memory.notes.filter((n) => n.name !== gone?.name);
  const used = gone ? Math.max(0, memory.used - gone.bytes) : memory.used;
  const full = nearlyFull(used, memory.cap);
  const now = Date.now();

  const remove = (note: MemoryNote) => {
    if (goneRef.current) commitDelete();
    goneRef.current = note;
    setGone(note);
    if (open === note.name) setOpen(null);
    timer.current = setTimeout(commitDelete, UNDO_MS);
  };
  const undo = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    goneRef.current = null;
    setGone(null);
  };
  const toggle = (note: MemoryNote | null) => {
    const next = note && open !== note.name ? note : null;
    setOpen(next?.name ?? null);
    setDraft(next ? splitNote(next.text) : null);
    setDraftFrom(next?.text ?? null);
    setDirty(false);
  };
  const save = (note: MemoryNote) => {
    if (!draft) return;
    saveLotusBotNote(note.name, joinNote(draft)).then(
      (next) => {
        setMemory(next);
        toggle(null);
      },
      (e) => setError(String(e)),
    );
  };

  const editor = (note: MemoryNote) =>
    draft ? (
      <div className="lotusbot-note-editor">
        {draft.header ? (
          <Input
            aria-label={`${noteTitle(note)} summary`}
            placeholder="One line: what this note holds"
            value={draft.description}
            onChange={(e) => {
              setDraft({ ...draft, description: e.target.value });
              setDirty(true);
            }}
          />
        ) : null}
        <textarea
          aria-label={`${noteTitle(note)} text`}
          className="ui-field w-full"
          rows={5}
          autoFocus
          value={draft.body}
          onChange={(e) => {
            setDraft({ ...draft, body: e.target.value });
            setDirty(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") toggle(null);
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save(note);
          }}
        />
        <div className="lotusbot-note-foot">
          <span className="ds-t-meta text-(--ui-ink-4)">LotusBot sees it from its next message · ⌘↵ save · Esc cancel</span>
          <span className="flex-1" />
          <Button size="sm" variant="secondary" onClick={() => toggle(null)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={() => save(note)}>
            Save
          </Button>
        </div>
      </div>
    ) : null;

  const row = (note: MemoryNote) => {
    const title = noteTitle(note);
    const editing = open === note.name;
    return (
      <SettingRow
        key={note.name}
        leading={<IconTile>{note.index ? "≡" : title.charAt(0).toUpperCase()}</IconTile>}
        label={
          <>
            {title}
            {note.index ? <span className="ui-tag">Always read</span> : null}
            {note.index && note.bytes > MEMORY_INDEX_CAP ? (
              <span className="ui-tag" data-tone="warn" title="LotusBot reads only the first 2 KB of the index; the lines after it are left out.">
                Over 2 KB
              </span>
            ) : null}
          </>
        }
        description={
          note.index && note.bytes > MEMORY_INDEX_CAP ? (
            <span className="lotusbot-note-summary text-(--ds-warning)">LotusBot reads only the first 2 KB. It is told to shorten the index; or edit it here.</span>
          ) : (
            <span className="lotusbot-note-summary">{note.summary || "Empty"}</span>
          )
        }
        selected={editing}
        expanded={editing}
        body={editing ? editor(note) : null}
      >
        <span className="ds-t-meta whitespace-nowrap tabular-nums text-(--ui-ink-4)">
          {kb(note.bytes)} · {noteAge(note.modifiedMs, now)}
        </span>
        {note.index ? null : (
          <Button className="ui-row-reveal" variant="ghost" size="sm" icon aria-label={`Delete ${title}`} onClick={() => remove(note)}>
            <Trash2 size={13} />
          </Button>
        )}
        <Button className="ui-row-reveal" variant="ghost" size="sm" icon aria-label={`Edit ${title}`} aria-expanded={editing} onClick={() => toggle(note)}>
          <Pencil size={13} />
        </Button>
      </SettingRow>
    );
  };

  return (
    <SettingsGroup
      title="Memory"
      meta={notes.length ? `${kb(used)} of ${kb(memory.cap)}` : undefined}
      description="What LotusBot has learned about you and your work. It tells you in the chat each time it writes here. The index goes with every message; other notes are read only when needed."
      footer={error ? <span role="alert" className="text-red-400">{error}</span> : undefined}
    >
      {notes.length === 0 ? (
        <div className="lotusbot-memory-empty">
          <span className="lotusbot-memory-orb" aria-hidden>
            ✦
          </span>
          <p className="ds-t-body">Nothing remembered yet</p>
          <span className="ds-t-meta">
            Tell LotusBot something worth keeping, like <code>Remember that I review PRs before 10:00</code>
          </span>
        </div>
      ) : (
        <>
          <div className="lotusbot-memory" data-full={full ? "" : undefined}>
            <div className="lotusbot-strip" role="img" aria-label={`Memory: ${kb(used)} of ${kb(memory.cap)}`}>
              {notes.map((n) => (
                <i key={n.name} data-index={n.index ? "" : undefined} data-open={open === n.name ? "" : undefined} style={{ flexGrow: Math.max(n.bytes, 1) }} />
              ))}
              <i data-free="" style={{ flexGrow: Math.max(memory.cap - used, 0) }} />
            </div>
            {full ? (
              <p className="lotusbot-memory-callout ds-t-meta" role="note">
                <b>Almost full.</b> When a new note does not fit, LotusBot first shortens older notes and tells you what it changed. Or raise the limit below.
              </p>
            ) : null}
          </div>
          {notes.map(row)}
        </>
      )}
      {gone ? (
        <Toast
          title={`Forgot “${noteTitle(gone)}”`}
          action={
            <Button size="sm" variant="secondary" onClick={undo}>
              Undo
            </Button>
          }
        />
      ) : null}
    </SettingsGroup>
  );
}
