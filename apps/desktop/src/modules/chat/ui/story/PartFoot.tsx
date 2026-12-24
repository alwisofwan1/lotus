"use client";
import { useState } from "react";
import { sayTime } from "../../domain/story/remind";
import type { SetReminder, StoryAct, StoryBlock, StorySignal } from "../../domain/story/story";
import { sourceName } from "../../domain/story/words";
import { RemindTimes } from "./RemindTimes";
import { useStoryDesk } from "./story-context";

/** Under the tools of one message: its reminder, and the quiet ways out (open it, later, not needed). */
export function PartFoot({ signal, blocks }: { signal: StorySignal; blocks: StoryBlock[] }) {
  const { words, reminder, outcome, act, open } = useStoryDesk();
  /** When the user asked for the times; null: not asking. */
  const [asked, setAsked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = outcome(signal.key);
  const settled = Boolean(done.reply || done.task);
  // The send box has its own way to the message.
  const answers = blocks.some((b) => (b.type === "reply" && !b.ask) || b.type === "slots");
  // Its date is kept already, with its own reminders and its own way out.
  const kept = blocks.some((b) => b.type === "errand" || b.type === "move");
  const deadline = blocks.find((b) => b.type === "deadline");

  const run = async (what: StoryAct) => {
    setBusy(true);
    setError(null);
    try {
      await act(signal.key, what);
      setAsked(null);
    } catch (reason) {
      setError(String(reason));
    }
    setBusy(false);
  };

  return (
    <>
      {asked === null && done.remind && (
        <ReminderLine person={signal.person} set={done.remind} busy={busy} onChange={() => setAsked(Date.now())} onCancel={() => void run({ type: "forget" })} />
      )}
      {asked !== null && <RemindTimes now={asked} dueMs={deadline?.dueMs ?? null} person={signal.person} busy={busy} onPick={(atMs) => void run({ type: "remind", atMs })} />}
      {error && (
        <p className="story-error" role="alert">
          {error}
        </p>
      )}
      <div className="story-links story-links--foot">
        {!answers && (
          <button type="button" className="story-link" onClick={(event) => open(signal.link, event)}>
            {words.openIn(sourceName(signal.source))}
          </button>
        )}
        {!kept && !settled && asked === null && done.remind?.state !== "waiting" && (
          <button type="button" className="story-link" disabled={busy} onClick={() => setAsked(Date.now())}>
            {reminder ? words.remindAgain : words.remindMe}
          </button>
        )}
        {!kept && !settled && (reminder || !answers) && (
          <button type="button" className="story-link" disabled={busy} onClick={() => void run({ type: "skip" })}>
            {reminder ? words.noMore : words.skip}
          </button>
        )}
      </div>
    </>
  );
}

function ReminderLine({ person, set, busy, onChange, onCancel }: { person: string; set: SetReminder; busy: boolean; onChange: () => void; onCancel: () => void }) {
  const { words } = useStoryDesk();
  const [now] = useState(() => Date.now());
  const when = sayTime(set.atMs, words, now);
  if (set.state !== "waiting") {
    const said = {
      told: () => words.reminded(when),
      answered: () => words.noNeed(person, sayTime(set.wroteMs ?? set.atMs, words, now)),
      cancelled: () => words.cancelled,
    }[set.state];
    return (
      <p className="story-soft" role="status">
        {said()}
      </p>
    );
  }
  return (
    <div className="story-kept" role="status">
      <span>
        {words.willRemind} <b>{when}</b>.
      </span>
      <button type="button" className="story-link" disabled={busy} onClick={onChange}>
        {words.change}
      </button>
      <button type="button" className="story-link" disabled={busy} onClick={onCancel}>
        {words.cancel}
      </button>
    </div>
  );
}
