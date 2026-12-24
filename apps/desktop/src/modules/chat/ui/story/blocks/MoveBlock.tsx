"use client";
import { dayOf, daysBetween, waiting } from "../../../domain/errand/errand";
import { dayName, dayTime, errandWords, timeOf } from "../../../domain/errand/words";
import type { BlockOf } from "../../../domain/story/story";
import { useErrands } from "../../../runtime/errand-client";
import { BoldList, ErrandError } from "../../errand/ErrandLine";
import { useNow } from "../use-now";

/** Somebody asked for another day. LotusBot never moves it by itself. */
export function MoveBlock({ block }: { block: BlockOf<"move"> }) {
  const { errands, busy, error, act } = useErrands([block.errand]);
  const now = useNow();
  const errand = errands?.[0];
  if (!errand) return <ErrandError error={error} />;
  const words = errandWords(errand.lang);
  const { fromMs, atMs, allDay } = block;
  // Only the hour changes: then the day says nothing.
  const name = (ms: number) => (daysBetween(fromMs, atMs) === 0 && !allDay ? timeOf(ms) : dayName(ms, words, now));
  const times = waiting(errand).map((n) => dayTime(n.atMs, words, now));
  if (errand.state !== "open") {
    return (
      <p className="story-soft" role="status">
        {errand.state === "done" ? `${words.doneSaid} ${words.noMore}` : words.noReminder}
      </p>
    );
  }
  if (dayOf(errand)?.atMs === atMs) {
    return (
      <p role="status">
        {times.length > 0 ? (
          <>
            {words.remindMoved} <BoldList items={times} and={words.and} />.
          </>
        ) : (
          <>
            {words.movedTo} <b>{name(atMs)}</b>.
          </>
        )}
      </p>
    );
  }
  if (errand.keptFrom.includes(atMs)) {
    return (
      <p className="story-soft" role="status">
        {words.stayed(name(fromMs))}
      </p>
    );
  }
  return (
    <>
      <div className="story-picks">
        <button type="button" className="story-pill" disabled={busy} onClick={() => void act(errand.id, { type: "move", atMs, allDay })}>
          {words.moveTo(name(atMs))}
        </button>
        <button type="button" className="story-pill" disabled={busy} onClick={() => void act(errand.id, { type: "keep", atMs })}>
          {words.stay(name(fromMs))}
        </button>
      </div>
      <ErrandError error={error} />
    </>
  );
}
