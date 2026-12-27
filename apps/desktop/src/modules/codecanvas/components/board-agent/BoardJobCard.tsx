"use client";
import { useState } from "react";
import { RotateCw } from "lucide-react";
import { openLink } from "@/lib/link-router";
import type { JobCompare } from "../../hooks/useBoardCompare";
import type { JobPhase } from "../../services/board-agent/board-build";
import { pathOfPage, webAddress } from "../../services/board-agent/board-compare";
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
  /** The difference the user looks at on the page. */
  picked: number | null;
  onShow: (index: number) => void;
}

/** "Add to project" in the thread: what the user said, how the agent is doing, and whether the page matches. */
export function BoardJobCard({ job, compare, onGo, onCompare, onFix, picked, onShow }: Props) {
  const [all, setAll] = useState(false);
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
    const again = <button type="button" data-again aria-label="Compare again" title="Compare again" onClick={() => onCompare(url)}><RotateCw size={15} aria-hidden="true" /></button>;
    const open = <button type="button" data-main={differences.length === 0 || undefined} onClick={(event) => void openLink(url, { click: event })}>Open the page</button>;
    if (differences.length === 0) {
      return card("done", "Matches the design", path, <>
        <p>{`Every size, space and colour is the same at ${job.w}\u00a0×\u00a0${job.h}. Other sizes, hover and error messages are not checked.`}</p>
        <div>{open}{go()}{again}</div>
      </>);
    }
    return card("differs", many(differences.length), path, <>
      <ul>
        {differences.slice(0, all ? undefined : MAX_LISTED).map((it, i) => (
          <li key={`${it.what} ${it.says}`}>
            <button type="button" aria-current={i === picked || undefined} title={`${it.what} ${it.says}`} onClick={() => onShow(i)}>
              <i aria-hidden="true">{i + 1}</i>
              <b>{it.what}{it.times > 1 ? ` · ${it.times} places` : ""}</b>
              <span>{it.is && it.should ? <>{it.is}<span aria-label="should be"> → </span><strong>{it.should}</strong></> : it.says.replace(/^is /, "")}</span>
            </button>
          </li>
        ))}
        {!all && differences.length > MAX_LISTED ? <li><button type="button" data-more onClick={() => setAll(true)}>{`Show ${differences.length - MAX_LISTED} more`}</button></li> : null}
      </ul>
      <div><button type="button" data-main onClick={onFix}>{differences.length === 1 ? "Fix it" : "Fix all"}</button>{go()}{again}</div>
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
