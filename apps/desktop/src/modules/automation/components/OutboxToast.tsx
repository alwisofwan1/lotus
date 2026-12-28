"use client";

import { Check, CircleX, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { AutomationClient, AutomationDraft, HeldSend, OutboxOutcome } from "../services/automation-api";
import { heldLabel, outcomeLabel } from "../services/outbox";

/** How long a sent outcome stays; a failure stays until it is closed. */
export const OUTCOME_MS = 6_000;

type Shown = OutboxOutcome & { key: number; subject: string | null };

/**
 * Undo after Send (mockup › Toast + Undo): what waits in the outbox, each with Undo and a line
 * that drains until it goes, then what became of it. Lives on the surface, not the card, because
 * the card is gone the moment its item is held.
 */
export function OutboxToast({ client, held, heldItems }: { client: AutomationClient; held: HeldSend[]; heldItems: AutomationDraft[] }) {
  const [shown, setShown] = useState<Shown[]>([]);
  const [late, setLate] = useState<string | null>(null);
  const subjects = useRef(new Map<string, string>());
  const seq = useRef(0);

  // Remembered while held: by the time the outcome arrives the item has left every list. Before the
  // toast is on screen, because the outcome can come right after.
  useLayoutEffect(() => {
    for (const item of heldItems) subjects.current.set(item.id, item.subject);
  }, [heldItems]);

  useEffect(() => {
    if (!client.onOutbox) return;
    const off = client.onOutbox((outcome) => {
      const key = ++seq.current;
      setShown((list) =>
        [...list.filter((s) => s.draftId !== outcome.draftId), { ...outcome, key, subject: subjects.current.get(outcome.draftId) ?? null }].slice(-3),
      );
      if (outcome.ok) setTimeout(() => setShown((list) => list.filter((s) => s.key !== key)), OUTCOME_MS);
    });
    // A client without an event bus may hand back something else; only a function unsubscribes.
    return typeof off === "function" ? off : undefined;
  }, [client]);

  const undo = async (draftId: string) => {
    setLate(null);
    const undone = await client.undoHeld?.(draftId).catch(() => false);
    if (!undone) setLate(draftId);
  };

  if (held.length === 0 && shown.length === 0 && !late) return null;
  return (
    <div className="au-toasts" role="status" aria-live="polite" aria-label="Outbox">
      {held.map((h) => (
        <HeldToast key={h.draftId} held={h} subject={heldItems.find((d) => d.id === h.draftId)?.subject ?? null} onUndo={() => void undo(h.draftId)} />
      ))}
      {late && !shown.some((s) => s.draftId === late) ? (
        <div className="au-toast" data-tone="info">
          <span className="au-toast-text">Too late to undo: it is already on its way.</span>
          <button type="button" className="rs-icon-button au-toast-x" aria-label="Close" onClick={() => setLate(null)}>
            <X size={13} aria-hidden />
          </button>
        </div>
      ) : null}
      {shown.map((s) => (
        <div key={s.key} className="au-toast" data-tone={s.ok ? "ok" : "fail"}>
          {s.ok ? <Check size={14} className="au-toast-icon" aria-hidden /> : <CircleX size={14} className="au-toast-icon" aria-hidden />}
          <span className="au-toast-text">
            {outcomeLabel(s)}
            {s.subject ? <span className="au-toast-subject"> · {s.subject}</span> : null}
          </span>
          {s.ok && s.url ? (
            <a className="rs-button rs-button--ghost au-toast-act" href={s.url} target="_blank" rel="noreferrer">
              View
            </a>
          ) : null}
          <button
            type="button"
            className="rs-icon-button au-toast-x"
            aria-label="Close"
            onClick={() => {
              setShown((list) => list.filter((x) => x.key !== s.key));
              if (late === s.draftId) setLate(null);
            }}
          >
            <X size={13} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}

function HeldToast({ held, subject, onUndo }: { held: HeldSend; subject: string | null; onUndo: () => void }) {
  // Measured once, when it appears: the line drains over what is left of the hold.
  const [left] = useState(() => Math.max(0, held.dueMs - Date.now()));
  return (
    <div className="au-toast" data-tone="held">
      <span className="au-toast-text">
        {heldLabel(held)}
        {subject ? <span className="au-toast-subject"> · {subject}</span> : null}
      </span>
      <button type="button" className="rs-button rs-button--ghost au-toast-act" onClick={onUndo}>
        Undo
      </button>
      <span className="au-toast-drain" style={{ animationDuration: `${left}ms` }} aria-hidden />
    </div>
  );
}
