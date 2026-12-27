"use client";
import { useState } from "react";
import { openLink } from "@/lib/link-router";
import type { JobCompare } from "../../hooks/useBoardCompare";
import type { JobPhase } from "../../services/board-agent/board-build";
import { pathOfPage, webAddress, type Difference } from "../../services/board-agent/board-compare";
import type { BoardJobView } from "../../services/board-agent/board-job-watch";

const SAYS: Record<JobPhase, (name: string) => string> = {
  sent: (name) => `Sent to ${name}`,
  working: (name) => `${name} is adding it`,
  asks: (name) => `${name} needs your answer`,
  done: (name) => `${name} is done`,
  stopped: (name) => `${name} is not working on it`,
  gone: (name) => `${name} is no longer on this canvas`,
};
const MAX_LISTED = 6;
const many = (count: number) => (count === 1 ? "1 difference" : `${count} differences`);

interface Props {
  job: BoardJobView;
  compare: JobCompare;
  onGo: (agentId: string) => void;
  onCompare: (url: string) => void;
  onFix: () => void;
  onShow: (difference?: Difference) => void;
}

/** "Add to project" in the thread: what the user said, how the agent is doing, and whether the page matches. */
export function BoardJobCard({ job, compare, onGo, onCompare, onFix, onShow }: Props) {
  const { phase, name, step } = job.view;
  const { node, result } = compare;
  const go = (main = false) => <button type="button" data-main={main || undefined} onClick={() => onGo(job.agentId)}>{`Go to ${name}`}</button>;
  const card = (look: string, title: string, side: string, rest: React.ReactNode) => (
    <article className="board-turn">
      <div className="board-me"><p>{job.ask || "Add it to the project"}</p></div>
      <div className="board-job" data-phase={look}>
        <div role="status"><i aria-hidden="true" /><b>{title}</b><span>{side}</span></div>
        {rest}
      </div>
    </article>
  );

  if (phase !== "done" || !node) {
    const fixing = job.fixing && phase === "working" ? `Fixing ${many(job.fixing)}` : null;
    return card(phase, SAYS[phase](name), step ?? fixing ?? job.title, <>
      {phase === "done" ? <p>{`The answer of ${name} says where the page is, and what is still missing.`}</p> : null}
      {phase === "gone" ? null : <div>{go(phase === "done" || phase === "asks")}</div>}
    </>);
  }

  if (result?.state === "looking") return card("working", "Comparing with the design", result.step, null);

  if (result?.state === "done") {
    const { differences, url } = result;
    const path = pathOfPage(url);
    const open = <button type="button" data-main={differences.length === 0 || undefined} onClick={(event) => void openLink(url, { click: event })}>Open the page</button>;
    if (differences.length === 0) {
      return card("done", "Matches the design", path, <>
        <p>{`Every size, space and colour is the same at ${job.w}\u00a0×\u00a0${job.h}. Other sizes, hover and error messages are not checked.`}</p>
        <div>{open}{go()}</div>
      </>);
    }
    return card("differs", many(differences.length), path, <>
      <ul>
        {differences.slice(0, MAX_LISTED).map((it) => (
          <li key={`${it.what} ${it.says}`}><button type="button" title="Show it on the page" onClick={() => onShow(it)}><b>{it.what}</b>{` ${it.says}${it.times > 1 ? `, in ${it.times} places` : ""}`}</button></li>
        ))}
        {differences.length > MAX_LISTED ? <li>{`and ${differences.length - MAX_LISTED} more`}</li> : null}
      </ul>
      <div><button type="button" data-main onClick={onFix}>Fix them</button>{go()}</div>
    </>);
  }

  const words = result?.state === "off" ? `Nothing answers at ${new URL(result.url).host}. Start your app, and Lotus compares by itself.`
    : result?.state === "problem" ? result.says
      : job.url ? "Compare the page with this design." : "Where is the page? Lotus then compares it with this design.";
  return card("done", SAYS.done(name), job.title, <>
    <p>{words}</p>
    <Address key={job.url ?? ""} url={job.url ?? ""} onCompare={onCompare} />
    <div>{go()}</div>
  </>);
}

function Address({ url, onCompare }: { url: string; onCompare: (url: string) => void }) {
  const [typed, setTyped] = useState(url);
  const good = webAddress(typed);
  return (
    <form className="board-address" onSubmit={(event) => { event.preventDefault(); if (good) onCompare(good); }}>
      <input value={typed} aria-label="Address of the page" placeholder="localhost:3000/login" spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(event) => setTyped(event.target.value)} />
      <button type="submit" data-main disabled={!good}>Compare</button>
    </form>
  );
}
