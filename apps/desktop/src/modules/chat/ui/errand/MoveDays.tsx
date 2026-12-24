"use client";
import { useState } from "react";
import { laterDays, type ErrandDay } from "../../domain/errand/errand";
import { timeOf, type ErrandWords } from "../../domain/errand/words";
import { fieldTime } from "../../domain/story/remind";

/** Another day for it: the next two working days, or the user's own. */
export function MoveDays({ day, words, busy, now, onPick }: { day: ErrandDay; words: ErrandWords; busy: boolean; now: number; onPick: (atMs: number) => void }) {
  const days = laterDays(day, now);
  const cut = day.allDay ? 10 : 16;
  const [own, setOwn] = useState(() => fieldTime(days[0]).slice(0, cut));
  // A date alone would be read as UTC. Empty or half typed is NaN: nothing to set yet.
  const ownAt = new Date(day.allDay ? `${own}T00:00` : own).getTime();
  return (
    <div className="story-when errand-move">
      <div className="story-slots">
        {days.map((at) => (
          <button key={at} type="button" className="story-slot" disabled={busy} onClick={() => onPick(at)}>
            <b>{new Date(at).toLocaleDateString(words.locale, { weekday: "long" })} {new Date(at).getDate()}</b>
            <small>{day.allDay ? words.anyTime : words.at(timeOf(at))}</small>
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
          {words.pickOwn}{" "}
          <input type={day.allDay ? "date" : "datetime-local"} value={own} min={fieldTime(now).slice(0, cut)} disabled={busy} onChange={(event) => setOwn(event.target.value)} />
        </label>
        <button type="submit" className="story-link" disabled={busy || !(ownAt > now)}>
          {words.set}
        </button>
      </form>
    </div>
  );
}
