"use client";
import { Pencil, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Toast } from "@/components/ui/toast";
import { kb, nearlyFull, noteAge, noteTitle, type LotusBotMemory, type MemoryNote } from "@/modules/chat/domain/lotusbot-memory";
import { deleteLotusBotNote, getLotusBotMemory, onChatRailChange, saveLotusBotNote } from "@/modules/chat/runtime/chat-runtime-client";
import { SettingsGroup } from "../components/SettingsGroup";

/** How long a deleted note can be taken back before it is really deleted. */
export const UNDO_MS = 5000;

/**
 * Settings › LotusBot › Memory (#386, mockups/lotusbot-profile-memory.html). A strip shows every note
 * as a block as wide as its size; the list puts the index ("Always read") above the notes LotusBot
 * opens only when needed. Edit in place; delete at once with five seconds to undo.
 */
export function LotusBotMemorySection({ capKb }: { capKb: number }) {
  const [memory, setMemory] = useState<LotusBotMemory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [hot, setHot] = useState<string | null>(null);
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
  const edit = (note: MemoryNote | null) => {
    setOpen(note && open !== note.name ? note.name : null);
    setDraft(note?.text.trimEnd() ?? "");
  };
  const save = (note: MemoryNote) => {
    saveLotusBotNote(note.name, draft).then(
      (next) => {
        setMemory(next);
        setOpen(null);
      },
      (e) => setError(String(e)),
    );
  };

  const row = (note: MemoryNote) => {
    const title = noteTitle(note);
    const editing = open === note.name;
    return (
      <li key={note.name} className="lotusbot-note-item">
        <div
          className="lotusbot-note"
          data-index={note.index ? "" : undefined}
          data-open={editing ? "" : undefined}
          onMouseEnter={() => setHot(note.name)}
          onMouseLeave={() => setHot(null)}
        >
          <span className="lotusbot-note-glyph" aria-hidden>
            {note.index ? "≡" : title.charAt(0).toUpperCase()}
          </span>
          <span className="lotusbot-note-text">
            <span className="lotusbot-note-title">
              {title}
              {note.index ? <span className="lotusbot-note-tag">· the list LotusBot reads first</span> : null}
            </span>
            <span className="lotusbot-note-summary">{note.summary || "Empty"}</span>
          </span>
          <span className="lotusbot-note-side">
            <span className="lotusbot-note-when">
              {kb(note.bytes)} · {noteAge(note.modifiedMs, now)}
            </span>
            <span className="lotusbot-note-acts">
              <button type="button" className="lotusbot-note-btn" aria-label={`Edit ${title}`} aria-expanded={editing} onClick={() => edit(note)}>
                <Pencil size={13} aria-hidden />
              </button>
              {note.index ? null : (
                <button type="button" className="lotusbot-note-btn" aria-label={`Delete ${title}`} onClick={() => remove(note)}>
                  <X size={14} aria-hidden />
                </button>
              )}
            </span>
          </span>
        </div>
        {editing ? (
          <div className="lotusbot-note-editor">
            <textarea
              aria-label={`${title} text`}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") edit(null);
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save(note);
              }}
            />
            <div className="lotusbot-note-foot">
              <span>LotusBot sees it from its next message · ⌘↵ save · Esc cancel</span>
              <span className="flex-1" />
              <Button size="sm" variant="secondary" onClick={() => edit(null)}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" onClick={() => save(note)}>
                Save
              </Button>
            </div>
          </div>
        ) : null}
      </li>
    );
  };

  const index = notes.filter((n) => n.index);
  const rest = notes.filter((n) => !n.index);

  return (
    <SettingsGroup
      title="Memory"
      meta="Written by LotusBot · it tells you each time"
      description="What LotusBot has learned about you and your work. Fix or remove anything that is wrong."
      footer={error ? <span role="alert" className="text-red-400">{error}</span> : undefined}
    >
      {notes.length === 0 ? (
        <div className="lotusbot-memory-empty">
          <span className="lotusbot-memory-orb" aria-hidden>
            ✦
          </span>
          <p>Nothing remembered yet</p>
          <span>
            Tell LotusBot something worth keeping, like <code>Remember that I review PRs before 10:00</code>
          </span>
        </div>
      ) : (
        <div className="lotusbot-memory" data-full={full ? "" : undefined}>
          <div className="lotusbot-strip" role="img" aria-label={`Memory: ${kb(used)} of ${kb(memory.cap)}`}>
            {notes.map((n) => (
              <i key={n.name} data-index={n.index ? "" : undefined} data-hot={hot === n.name ? "" : undefined} style={{ flexGrow: Math.max(n.bytes, 1) }} />
            ))}
            <i data-free="" style={{ flexGrow: Math.max(memory.cap - used, 0) }} />
          </div>
          <div className="lotusbot-legend">
            <span>
              <b>{kb(used)}</b> of {kb(memory.cap)}
            </span>
            <span data-key="index">Index, every message</span>
            <span data-key="note">Notes, when needed</span>
          </div>
          {full ? (
            <p className="lotusbot-memory-callout" role="note">
              <b>Almost full.</b> When a new note does not fit, LotusBot first shortens older notes and tells you what it changed. Or raise the limit below.
            </p>
          ) : null}
          <ul className="lotusbot-notes" aria-label="Memory notes">
            {index.length ? <li className="lotusbot-notes-divider" aria-hidden>Always read</li> : null}
            {index.map(row)}
            {rest.length ? <li className="lotusbot-notes-divider" aria-hidden>Read when needed</li> : null}
            {rest.map(row)}
          </ul>
        </div>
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
