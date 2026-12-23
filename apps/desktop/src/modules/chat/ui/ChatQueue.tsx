"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

import type { SendMode, SentMessage } from "../domain/composer";
import { queuedParts, type QueuePhase, type QueuedMessage } from "../domain/queue";
import { useFormatShortcut } from "@/lib/hooks/useShortcutLabel";

// mockups/chat-queue.html: no box and no badges. The words wait in order at the top of the
// composer; hover (or focus) gives three quiet verbs. A steered message has already left, so it
// keeps only a point and what it waits for.

/** What a steered message waits for. "queue" = the turn has only written text so far. */
const STEER_WHEN: Record<Exclude<SendMode, "send">, string> = {
  steer: "after this step",
  queue: "after this reply",
};

export interface QueueView {
  items: readonly QueuedMessage[];
  phase: QueuePhase;
  onSteer: (id: string) => void;
  onEdit: (id: string, text: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onSendNext: () => void;
  /** The message open in its editor, or null; the queue does not send that one meanwhile. */
  onEditing: (id: string | null) => void;
}

interface ChatQueueProps {
  /** Sent while the turn ran and not read yet: steered in, so no longer editable. */
  steered: readonly (SentMessage & { mode: Exclude<SendMode, "send"> })[];
  queue: QueueView;
  /** A turn runs: a queued message can still be steered in now. */
  running: boolean;
}

export function ChatQueue({ steered, queue, running }: ChatQueueProps) {
  const shortcut = useFormatShortcut();
  const [editing, setEditing] = useState<string | null>(null);
  const { items, phase, onEditing } = queue;
  // A message sent (or removed) while open in its editor closes the editor.
  const open = editing !== null && items.some((m) => m.id === editing) ? editing : null;
  useEffect(() => onEditing(open), [open, onEditing]);
  useEffect(() => () => onEditing(null), [onEditing]);
  if (steered.length === 0 && items.length === 0) return null;
  const paused = phase === "paused";

  return (
    <div className="chat-queue" data-paused={paused || undefined}>
      {items.length > 0 && (
        <div className="chat-queue-cap">
          <span>{paused ? "Paused" : "Up next"}</span>
          <span className="chat-queue-fill" />
          {(paused || items.length > 1) && (
            <button type="button" className="chat-queue-act" onClick={queue.onClear}>
              Clear
            </button>
          )}
          {paused && (
            <button type="button" className="chat-queue-act" data-strong="" onClick={queue.onSendNext} title={`Send the first one now · ${shortcut("⏎")} in an empty composer`}>
              Send next <kbd>{shortcut("⏎")}</kbd>
            </button>
          )}
        </div>
      )}
      <ol className="chat-queue-list" aria-label={paused ? "Queued, paused" : "Up next"}>
        {steered.map((m) => (
          <li key={m.clientRequestId} className="chat-queue-row" data-steered="">
            <span className="chat-queue-text">{queuedParts(m.text).shown}</span>
            <span className="chat-queue-when">{STEER_WHEN[m.mode]}</span>
          </li>
        ))}
        {items.map((m) => {
          // Only the typed words are read and edited; the notes, quotes and page before them stay.
          const { before, typed, shown } = queuedParts(m.text);
          return m.id === open ? (
            <QueueEditor
              key={m.id}
              text={typed}
              onDone={(text) => {
                if (text !== null && text !== typed) queue.onEdit(m.id, `${before}${text}`);
                setEditing(null);
              }}
            />
          ) : (
            <li key={m.id} className="chat-queue-row">
              <span className="chat-queue-text" title={shown}>
                {shown || m.attachments.map((a) => a.name).join(", ")}
              </span>
              <span className="chat-queue-acts">
                {running && (
                  <button type="button" className="chat-queue-act" data-strong="" onClick={() => queue.onSteer(m.id)} title="Claude reads it after the current step">
                    Steer now
                  </button>
                )}
                <button type="button" className="chat-queue-act" onClick={() => setEditing(m.id)}>
                  Edit
                </button>
                <button type="button" className="chat-queue-act" onClick={() => queue.onRemove(m.id)}>
                  Remove
                </button>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Edits a queued message where it stands. Enter saves, Shift+Enter breaks the line, Esc keeps the old words. */
function QueueEditor({ text, onDone }: { text: string; onDone: (text: string | null) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(text);
  const done = useRef(false);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  }, []);
  // Grows with its text: WebKit has no `field-sizing`.
  useLayoutEffect(() => {
    const area = ref.current;
    if (!area) return;
    area.style.height = "auto";
    area.style.height = `${area.scrollHeight}px`;
  }, [value]);
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      finish(value);
    }
  };
  return (
    <li className="chat-queue-row" data-editing="">
      <textarea
        ref={ref}
        className="chat-queue-editor"
        rows={1}
        value={value}
        aria-label="Edit queued message"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => finish(value)}
      />
    </li>
  );
}
