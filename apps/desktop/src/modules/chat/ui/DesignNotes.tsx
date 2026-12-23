"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type KeyboardEvent } from "react";

import { noteLines, notesLabel, summaryOf, type SentNote } from "../domain/design-notes";
import type { Pick } from "../domain/preview";
import { removeNotes, showOriginal, useOpenNote } from "../view-model/design-notes-store";
import "@/styles/design-notes.css";

// Mockup: mockups/browser-design-mode.html. The page draws the card and the pins; this is the list
// in the composer, and the numbered list a sent message keeps.

export const sendNotesLabel = (count: number): string => (count === 1 ? "Send note" : `Send ${notesLabel(count)}`);

export function NoteList({ notes, onOpen }: { notes: readonly Pick[]; onOpen?: (note: Pick) => void }) {
  const open = useOpenNote();
  if (notes.length === 0) return null;
  return (
    <section className="design-notes" aria-label={notesLabel(notes.length)}>
      <header className="design-notes-head">
        <b>{notesLabel(notes.length)}</b>
        {notes.some((pick) => pick.note && summaryOf(pick.note)) && <HoldForOriginal notes={notes} />}
        <button type="button" className="design-notes-act" onClick={() => removeNotes(notes)}>
          Clear
        </button>
      </header>
      <ol className="design-notes-rows">
        {notes.map((pick, i) => {
          const { top, low } = noteLines(pick);
          return (
            <li key={pick.id} data-on={pick.id === open || undefined}>
              <button type="button" className="design-notes-go" onClick={() => onOpen?.(pick)}>
                <span className="design-notes-n">{i + 1}</span>
                <span className="design-notes-text">
                  <span>{top}</span>
                  <small title={low}>{low}</small>
                </span>
              </button>
              <button type="button" className="design-notes-x" aria-label={`Remove note ${i + 1}`} onClick={() => removeNotes([pick])}>
                <X size={12} aria-hidden />
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function HoldForOriginal({ notes }: { notes: readonly Pick[] }) {
  const held = useRef(false);
  const hold = (on: boolean) => {
    if (held.current === on) return;
    held.current = on;
    showOriginal(notes, on);
  };
  // Taken away while held (the last change undone, the notes sent): the page gets its changes back.
  const release = useRef(() => {});
  useEffect(() => {
    release.current = () => hold(false);
  });
  useEffect(() => () => release.current(), []);
  const onKey = (on: boolean) => (event: KeyboardEvent) => {
    if (event.key !== " " && event.key !== "Enter") return;
    event.preventDefault();
    hold(on);
  };
  return (
    <button
      type="button"
      className="design-notes-act"
      title="Hold to see the page without your changes"
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        hold(true);
      }}
      onPointerUp={() => hold(false)}
      onPointerCancel={() => hold(false)}
      onLostPointerCapture={() => hold(false)}
      onKeyDown={onKey(true)}
      onKeyUp={onKey(false)}
      onBlur={() => hold(false)}
    >
      Hold for original
    </button>
  );
}

export function SentNotes({ notes }: { notes: readonly SentNote[] }) {
  if (notes.length === 0) return null;
  return (
    <ol className="design-notes-sent" aria-label={notesLabel(notes.length)}>
      {notes.map((note) => (
        <li key={note.n}>
          <span className="design-notes-n">{note.n}</span>
          <span>{note.says}</span>
        </li>
      ))}
    </ol>
  );
}
