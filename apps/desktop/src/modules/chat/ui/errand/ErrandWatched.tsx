"use client";
import "@/styles/lotusbot-errand.css";
import type { MouseEvent } from "react";
import { waitOf, type Errand, type ErrandAct } from "../../domain/errand/errand";
import { dateOf, errandWords } from "../../domain/errand/words";
import { LinkButton } from "./ErrandLine";

/** What LotusBot waits for on GitHub: told once, then it stops. */
export function ErrandWatched({ errand, busy, act, open }: {
  errand: Errand;
  busy: boolean;
  act: (act: ErrandAct) => Promise<boolean>;
  open: (link: string, event: MouseEvent) => void;
}) {
  const words = errandWords(errand.lang);
  const wait = waitOf(errand);
  if (!wait) return null;
  if (errand.news || errand.state !== "open") {
    return (
      <p className="story-soft" role="status">
        {errand.news ? words.toldEvent : words.stopped}
      </p>
    );
  }
  return (
    <>
      <p>
        {words.watching}{" "}
        <button type="button" className="story-person" title={words.openItem} onClick={(event) => open(wait.link, event)}>
          {wait.target}
        </button>
        , “{wait.name}”. {words.once[wait.happening]}
      </p>
      <p className="story-soft">{words.untilThen(dateOf(wait.untilMs, words))}</p>
      <div className="story-links">
        <LinkButton disabled={busy} onClick={() => void act({ type: "cancel" })}>
          {words.cancel}
        </LinkButton>
      </div>
    </>
  );
}
