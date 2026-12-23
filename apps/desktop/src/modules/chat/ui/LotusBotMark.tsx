"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useLotusSettings } from "@/modules/lotus-settings/lotus-settings-context";
import { MEMORY_INDEX, joinNote, rememberedNotes, splitNote, type MemoryNote } from "../domain/lotusbot-memory";
import { soulAvatar } from "../domain/lotusbot-soul";
import {
  deleteLotusBotNote,
  getLotusBotMemory,
  getLotusBotSoul,
  getOffRecord,
  onChatRailChange,
  saveLotusBotNote,
  setOffRecord,
} from "../runtime/chat-runtime-client";

/** LotusBot's name and avatar from its Soul (#383): the emoji picked in Settings, else its name's initial. Saving a Soul moves the rail, so it reads again then. */
export function useLotusBotFace(enabled: boolean): { name: string; avatar: string } {
  const [face, setFace] = useState({ name: "LotusBot", avatar: "L" });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = () => void getLotusBotSoul().then(({ soul }) => live && setFace({ name: soul.name.trim() || "LotusBot", avatar: soulAvatar(soul) }), () => {});
    read();
    const stop = onChatRailChange(read);
    return () => {
      live = false;
      stop();
    };
  }, [enabled]);
  return face;
}

export function useLotusBotAvatar(enabled: boolean): string {
  return useLotusBotFace(enabled).avatar;
}

/** Drawn where other chats show their runner's logo. */
export function LotusBotMark({ text }: { text: string }) {
  return (
    <span aria-hidden className="chat-lotusbot-mark">
      {text}
    </span>
  );
}

/** The folder of the LotusBot thread on screen; null in every other chat (#386). */
export const LotusBotFolderContext = createContext<string | null>(null);

/** Under a LotusBot reply: one quiet chip per note the turn wrote. A click shows the note, with
 *  Edit and Forget (Undo for a few seconds); "All memory" opens Settings › LotusBot (#386, #402). */
export function RememberedChips({ paths }: { paths: readonly string[] }) {
  const folder = useContext(LotusBotFolderContext);
  const names = folder ? rememberedNotes(paths, folder) : [];
  if (names.length === 0) return null;
  return (
    <div className="chat-remembered" aria-label="Saved to Memory">
      {names.map((name) => (
        <RememberedChip key={name} name={name} />
      ))}
    </div>
  );
}

const UNDO_MS = 8000;

function RememberedChip({ name }: { name: string }) {
  const { openSettings } = useLotusSettings();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<MemoryNote | null>(null);
  const [missing, setMissing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What Forget removed: the note and the index as they were, put back by Undo.
  const [forgotten, setForgotten] = useState<{ note: string; index: string | null } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const load = () =>
    getLotusBotMemory().then(
      (memory) => {
        const found = memory.notes.find((n) => n.name === name) ?? null;
        setNote(found);
        setMissing(found === null);
      },
      (reason) => setError(String(reason)),
    );

  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const esc = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  useEffect(() => {
    if (!forgotten) return;
    const timer = setTimeout(() => setForgotten(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [forgotten]);

  const toggle = () => {
    if (open) return setOpen(false);
    setDraft(null);
    setError(null);
    setOpen(true);
    void load();
  };

  const save = async () => {
    if (!note || draft === null) return;
    try {
      const memory = await saveLotusBotNote(name, joinNote({ ...splitNote(note.text), body: draft }));
      setNote(memory.notes.find((n) => n.name === name) ?? null);
      setDraft(null);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const forget = async () => {
    if (!note) return;
    try {
      const before = await getLotusBotMemory();
      const index = before.notes.find((n) => n.name === MEMORY_INDEX)?.text ?? null;
      await deleteLotusBotNote(name);
      setForgotten({ note: note.text, index });
      setOpen(false);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const undo = async () => {
    if (!forgotten) return;
    try {
      if (forgotten.index !== null) await saveLotusBotNote(MEMORY_INDEX, forgotten.index);
      await saveLotusBotNote(name, forgotten.note);
      setForgotten(null);
      setMissing(false);
    } catch (reason) {
      setError(String(reason));
    }
  };

  const gone = forgotten !== null;
  return (
    <div className="chat-remembered-item" ref={ref}>
      <button
        type="button"
        className="chat-remembered-chip"
        data-gone={gone || undefined}
        aria-expanded={open}
        disabled={gone}
        onClick={toggle}
      >
        <span aria-hidden>✦</span>
        {gone ? `Forgotten · ${name}` : `Remembered · ${name}`}
      </button>
      {gone && (
        <button type="button" className="chat-remembered-undo" onClick={() => void undo()}>
          Undo
        </button>
      )}
      {open && (
        <div className="chat-remembered-pop" role="dialog" aria-label={`Memory note ${name}`}>
          <div className="chat-remembered-pop-key">Saved to Memory · memory/{name}.md</div>
          {missing ? (
            <p className="chat-remembered-pop-text">This note is no longer in Memory.</p>
          ) : !note ? (
            <p className="chat-remembered-pop-text">Loading…</p>
          ) : draft !== null ? (
            <textarea
              className="chat-remembered-pop-edit"
              aria-label="Note text"
              value={draft}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
            />
          ) : (
            <p className="chat-remembered-pop-text">{splitNote(note.text).body || splitNote(note.text).description}</p>
          )}
          {error && <p className="chat-remembered-pop-error">{error}</p>}
          <div className="chat-remembered-pop-row">
            {note && !missing && (draft !== null ? (
              <>
                <button type="button" onClick={() => void save()}>Save</button>
                <button type="button" onClick={() => setDraft(null)}>Cancel</button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => setDraft(splitNote(note.text).body)}>Edit</button>
                <button type="button" onClick={() => void forget()}>Forget</button>
              </>
            ))}
            <span className="chat-remembered-pop-space" />
            <button type="button" onClick={() => openSettings({ section: "lotusbot" })}>All memory ↗</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** In LotusBot's composer (#402): while on, LotusBot saves nothing to Memory. Starts off each app run. */
export function useOffRecord(threadId: string, enabled: boolean): [boolean, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    getOffRecord(threadId).then((value) => live && setOn(value), () => {});
    return () => {
      live = false;
    };
  }, [threadId, enabled]);
  const toggle = () => {
    const next = !on;
    setOn(next);
    setOffRecord(threadId, next).catch(() => setOn(!next));
  };
  return [on, toggle];
}
