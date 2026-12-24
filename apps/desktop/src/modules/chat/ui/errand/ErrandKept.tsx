"use client";
import "@/styles/lotusbot-errand.css";
import { useState } from "react";
import { choices, dayOf, waiting, week, type Errand, type ErrandAct } from "../../domain/errand/errand";
import { dayName, dayTime, errandWords, nudgeName, timeOf } from "../../domain/errand/words";
import { useNow } from "../story/use-now";
import { BoldList, LinkButton } from "./ErrandLine";

interface ErrandProps {
  errand: Errand;
  busy: boolean;
  act: (act: ErrandAct) => Promise<boolean>;
}

/** What is kept for a day: the days until then, when LotusBot speaks up, and the way to change it. */
export function ErrandKept({ errand, busy, act }: ErrandProps) {
  const words = errandWords(errand.lang);
  const now = useNow();
  const [editing, setEditing] = useState(false);
  const day = dayOf(errand);
  if (!day) return null;
  const open = errand.state === "open";
  return (
    <>
      <WeekStrip errand={errand} now={now} />
      {open && editing ? (
        <div className="errand-edit">
          <div className="story-picks">
            {choices(errand, now).map((n) => (
              <button
                key={n.kind}
                type="button"
                className="story-pill"
                aria-pressed={n.state === "waiting"}
                disabled={busy}
                onClick={() => void act({ type: "nudge", kind: n.kind, on: n.state !== "waiting" })}
              >
                {nudgeName(n, day, words, now)}
              </button>
            ))}
          </div>
          <LinkButton onClick={() => setEditing(false)}>{words.finish}</LinkButton>
        </div>
      ) : (
        <KeptLine errand={errand} busy={busy} act={act} now={now} onEdit={() => setEditing(true)} />
      )}
    </>
  );
}

function KeptLine({ errand, busy, act, now, onEdit }: ErrandProps & { now: number; onEdit: () => void }) {
  const words = errandWords(errand.lang);
  const next = waiting(errand);
  const told = errand.nudges.filter((n) => n.state === "told").at(-1);
  const usual = choices(errand, now).filter((n) => n.kind !== "half_hour");
  if (errand.state === "done") {
    return (
      <p className="story-done" role="status">
        <b>{words.doneSaid}</b> {words.noMore}
      </p>
    );
  }
  if (errand.state === "open" && next.length > 0) {
    return (
      <div className="story-kept errand-kept" role="status">
        <span>
          {words.remind} <BoldList items={next.map((n) => dayTime(n.atMs, words, now))} and={words.and} />.
        </span>
        <LinkButton disabled={busy} onClick={onEdit}>
          {words.change}
        </LinkButton>
        <LinkButton disabled={busy} onClick={() => void act({ type: "cancel" })}>
          {words.cancel}
        </LinkButton>
      </div>
    );
  }
  if (errand.state === "open" && told) return <p className="story-soft">{words.told(dayTime(told.atMs, words, now))}</p>;
  const setAgain = async () => {
    if (errand.state === "cancelled") return void (await act({ type: "restore" }));
    // Every reminder was turned off one by one.
    for (const n of usual) await act({ type: "nudge", kind: n.kind, on: true });
  };
  return (
    <div className="story-kept errand-kept" role="status">
      <span>{words.noReminder}</span>
      {(errand.state === "cancelled" || usual.length > 0) && (
        <LinkButton disabled={busy} onClick={() => void setAgain()}>
          {words.again}
        </LinkButton>
      )}
    </div>
  );
}

function WeekStrip({ errand, now }: { errand: Errand; now: number }) {
  const words = errandWords(errand.lang);
  const days = week(errand, now);
  if (days.length === 0 || errand.state === "done") return null;
  const short = (ms: number) => new Date(ms).toLocaleDateString(words.locale, { weekday: "short" });
  // The line under it says the times; the strip only shows where they are.
  return (
    <ol className="errand-week" aria-label={words.strip}>
      {days.map((d) => (
        <li key={d.at} data-today={d.today || undefined} data-big={d.big || undefined} data-weekend={d.weekend || undefined} title={dayName(d.at, words, now)}>
          {d.today ? words.today : short(d.at)}
          <b>{new Date(d.at).getDate()}</b>
          <span>{d.nudge !== null && `⏰ ${timeOf(d.nudge)}`}</span>
        </li>
      ))}
    </ol>
  );
}
