"use client";
import "@/styles/lotusbot-errand.css";
import { useState } from "react";
import { dayOf, daysBetween, waiting, type Errand, type ErrandAct, type ErrandDay } from "../../domain/errand/errand";
import { dayName, draftTo, errandWords, inside, soonTime, timeOf } from "../../domain/errand/words";
import { railState } from "../../domain/story/shape";
import { wordsFor } from "../../domain/story/words";
import { StartRecipe } from "../recipe/StartRecipe";
import { SendBox } from "../story/SendBox";
import { SentNote } from "../story/SentNote";
import { useStoryDesk, useStoryPart } from "../story/story-context";
import { useNow } from "../story/use-now";
import { ErrandKept } from "./ErrandKept";
import { MoveDays } from "./MoveDays";

/** A reminder that came: say it is done, let the person know, or move the day. */
export function ErrandTold({ errand, busy, act }: { errand: Errand; busy: boolean; act: (act: ErrandAct) => Promise<boolean> }) {
  const { at: toldAt, outcome } = useStoryDesk();
  const { signal } = useStoryPart();
  const now = useNow();
  const [open, setOpen] = useState<"tell" | "move" | null>(null);
  const words = errandWords(errand.lang);
  const day = dayOf(errand);
  if (!day) return null;
  const moved = (errand.movedMs ?? 0) >= toldAt;
  const theDay = daysBetween(toldAt, day.atMs) <= 0;
  const sent = signal && outcome(signal.key).reply;
  const note = sent && <SentNote person={signal.person} text={sent.text} />;

  if (errand.state !== "open") return <>{note}<ErrandKept errand={errand} busy={busy} act={act} /></>;
  if (moved) {
    return (
      <>
        <p role="status">
          {words.movedTo} <b>{dayName(day.atMs, words, now)}</b>.{signal && !sent && ` ${words.notTold(signal.person)}`}
        </p>
        {note ?? (signal && <SendBox signal={signal} draft={draftTo(errand, day, "move", now)} link />)}
        <ErrandKept errand={errand} busy={busy} act={act} />
      </>
    );
  }
  if (!theDay && errand.ready) {
    const next = waiting(errand)[0];
    return (
      <>
        {note}
        <p className="story-done" role="status">
          <b>{words.readySaid}</b> {next && words.onceMore(soonTime(next.atMs, words, now))}
        </p>
      </>
    );
  }
  const toggle = (what: "tell" | "move") => setOpen((was) => (was === what ? null : what));
  return (
    <>
      {theDay && !day.allDay && <DayRail day={day} title={errand.title} lang={errand.lang} now={now} />}
      <div className="story-picks">
        {theDay && <StartRecipe task={errand.title} lang={errand.lang} />}
        <button type="button" className="story-pill" disabled={busy} onClick={() => void act({ type: theDay ? "done" : "ready" })}>
          {theDay ? words.doneIt : words.ready}
        </button>
        {signal && !sent && (
          <button type="button" className="story-pill" aria-expanded={open === "tell"} disabled={busy} onClick={() => toggle("tell")}>
            {words.tell(signal.person)}
          </button>
        )}
        <button type="button" className="story-pill" aria-expanded={open === "move"} disabled={busy} onClick={() => toggle("move")}>
          {words.move}
        </button>
      </div>
      {note}
      {open === "tell" && signal && !sent && <SendBox signal={signal} draft={draftTo(errand, day, theDay ? "today" : "before", now)} />}
      {open === "move" && <MoveDays day={day} words={words} busy={busy} now={now} onPick={(atMs) => void act({ type: "move", atMs, allDay: day.allDay })} />}
    </>
  );
}

/** From nine to its time, with now on it. */
function DayRail({ day, title, lang, now }: { day: ErrandDay; title: string; lang: Errand["lang"]; now: number }) {
  const from = new Date(day.atMs).setHours(9, 0, 0, 0);
  if (from >= day.atMs) return null;
  const words = wordsFor(lang);
  const { percent, tone } = railState(from, day.atMs, null, now);
  return (
    <div className="story-time" data-tone={tone}>
      <div className="story-rail" aria-hidden>
        <span className="story-rail-fill" style={{ width: `${percent}%` }} />
        <span className="story-rail-mark" style={{ left: `${percent}%` }}>
          {tone === "passed" ? words.passed : words.now}
        </span>
      </div>
      <div className="story-rail-ends">
        <span>{timeOf(from)}</span>
        <span>
          {timeOf(day.atMs)}, {inside(title).split(/\s+/)[0]}
        </span>
      </div>
    </div>
  );
}
