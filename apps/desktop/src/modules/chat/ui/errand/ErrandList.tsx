"use client";
import "@/styles/lotusbot-errand.css";
import { dayOf, waiting, waitOf, type Errand, type ErrandAct } from "../../domain/errand/errand";
import { capital, dateOf, dayTime, timeOf, type ErrandWords } from "../../domain/errand/words";
import { sourceName } from "../../domain/story/words";
import { useNow } from "../story/use-now";
import { LinkButton } from "./ErrandLine";

const heading = (errand: Errand, words: ErrandWords): string => {
  const day = dayOf(errand);
  return day ? new Date(day.atMs).toLocaleDateString(words.locale, { weekday: "long", day: "numeric", month: "long" }) : words.waitingFor;
};

/** Everything LotusBot keeps, by day; what waits for an event comes last. In the chat and in Settings. */
export function ErrandList({ errands, words, busy, act }: {
  errands: Errand[];
  words: ErrandWords;
  busy: boolean;
  act: (id: string, act: ErrandAct) => Promise<boolean>;
}) {
  const groups = new Map<string, Errand[]>();
  for (const errand of errands) {
    const name = heading(errand, words);
    groups.set(name, [...(groups.get(name) ?? []), errand]);
  }
  return [...groups].map(([name, group]) => (
    <section key={name} className="errand-list" aria-label={name}>
      <h3>{name}</h3>
      <ul>
        {group.map((errand) => (
          <ErrandRow key={errand.id} errand={errand} words={words} busy={busy} act={(what) => act(errand.id, what)} />
        ))}
      </ul>
    </section>
  ));
}

function ErrandRow({ errand, words, busy, act }: { errand: Errand; words: ErrandWords; busy: boolean; act: (act: ErrandAct) => Promise<boolean> }) {
  const now = useNow();
  const day = dayOf(errand);
  const wait = waitOf(errand);
  const times = waiting(errand).map((n) => dayTime(n.atMs, words, now));
  const notes = wait
    ? [wait.target.split("/").at(-1) ?? wait.target, words.endsBy(dateOf(wait.untilMs, words))]
    : [errand.person && words.askedBy(errand.person), times.length ? words.reminds(times.join(words.and)) : words.noTimes];
  const open = errand.state === "open";
  return (
    <li data-ended={open ? undefined : ""}>
      <time>{wait ? sourceName(wait.source) : day && (day.allDay ? words.anyTime : timeOf(day.atMs))}</time>
      <span>
        {wait ? words.event[wait.happening](errand.title) : errand.title}
        <small>{notes.filter(Boolean).map((n, i) => (i === 0 && !wait ? capital(n) : n)).join(" · ")}</small>
      </span>
      {open ? (
        <LinkButton disabled={busy} onClick={() => void act({ type: wait ? "cancel" : "done" })}>
          {wait ? words.stop : words.finish}
        </LinkButton>
      ) : (
        <span role="status">{words.ended[errand.state === "done" ? "done" : "cancelled"]}</span>
      )}
    </li>
  );
}
