"use client";
import { useState } from "react";
import { fieldTime, remindTimes, timeTitle } from "../../domain/story/remind";
import { useStoryDesk } from "./story-context";

/** A few good times to be reminded, and the user's own. `now` is when they asked. */
export function RemindTimes({ now, dueMs, person, busy, onPick }: {
  now: number;
  dueMs: number | null;
  person: string;
  busy: boolean;
  onPick: (at: number) => void;
}) {
  const { words, reminder } = useStoryDesk();
  const times = remindTimes({ now, dueMs, person, again: reminder, words });
  const [own, setOwn] = useState(() => fieldTime(times[times.length - 1].at));
  // An empty or half-typed field is NaN: nothing to set yet.
  const ownAt = new Date(own).getTime();
  return (
    <div className="story-when">
      <div className="story-slots">
        {times.map(({ at, note }) => (
          <button key={at} type="button" className="story-slot" disabled={busy} onClick={() => onPick(at)}>
            <b>{timeTitle(at, words, now)}</b>
            <small>{note}</small>
          </button>
        ))}
      </div>
      <form
        className="story-own"
        onSubmit={(event) => {
          event.preventDefault();
          onPick(ownAt);
        }}
      >
        <label>
          {words.pickOwn} <input type="datetime-local" value={own} min={fieldTime(now)} disabled={busy} onChange={(event) => setOwn(event.target.value)} />
        </label>
        <button type="submit" className="story-link" disabled={busy || !(ownAt > now)}>
          {words.setTime}
        </button>
      </form>
    </div>
  );
}
