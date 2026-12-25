"use client";
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { noteLines, notesLabel } from "@/modules/browser/domain/design-notes";
import { notesSent, notesToSend, onSendNotes, openNote, removeNotes, useNotesFor } from "@/modules/browser/store/design-notes-store";
import { withBrowserPicks } from "@/modules/workspace-shell/services/browser-link";
import { sendToNode, type MessageTarget } from "../../services/terminal-message";

interface BrowserNodeNotesProps {
  owner: string;
  agent: string;
  /** The terminal the browser is wired to. */
  target: MessageTarget | null;
}

/** The notes on the page wait here, a Canvas has no composer; Send gives the agent all of them at once. */
export function BrowserNodeNotes({ owner, agent, target }: BrowserNodeNotesProps) {
  const notes = useNotesFor(owner);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const send = async () => {
    if (!target || sending) return;
    setSending(true);
    setFailed(null);
    const picks = await notesToSend(owner);
    const sent = picks.length > 0 ? await sendToNode(target, withBrowserPicks("", picks, true)) : null;
    // They stay when the message did not arrive.
    if (sent?.ok) notesSent(picks, { message: null, only: true });
    else if (sent) setFailed(sent.reason);
    setSending(false);
  };
  // ⌘Enter in a note's card, from a page on this machine.
  const latest = useRef(send);
  useEffect(() => {
    latest.current = send;
  });
  useEffect(() => onSendNotes(owner, (trusted) => trusted && void latest.current()), [owner]);

  if (notes.length === 0) return null;
  const says = failed ?? (target ? null : "No terminal is wired to this browser");
  return (
    <div className="canvas-browser-notes" role="group" aria-label={notesLabel(notes.length)}>
      <ol>
        {notes.map((note, i) => {
          const { top, low } = noteLines(note);
          return (
            <li key={note.id}>
              <button type="button" title={`${top} · ${low}`} onClick={() => openNote(note)}>
                <b>{i + 1}</b>
                <span>{top}</span>
              </button>
              <button type="button" aria-label={`Remove note ${i + 1}`} title="Remove" onClick={() => removeNotes([note])}>
                <X size={11} aria-hidden />
              </button>
            </li>
          );
        })}
      </ol>
      {says && (
        <span className="canvas-browser-notes-says" role="status" title={says}>
          {says}
        </span>
      )}
      <button type="button" className="canvas-browser-notes-send" disabled={!target || sending} onClick={() => void send()}>
        {failed ? "Try again" : `Send to ${target ? agent : "agent"}`}
      </button>
    </div>
  );
}
