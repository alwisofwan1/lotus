"use client";
import { useState } from "react";
import { Columns2 } from "lucide-react";
import type { DeviceMode } from "@/lib/browser-viewport";
import { openLink } from "@/lib/link-router";
import type { JobCompare } from "../../hooks/useBoardCompare";
import { PHASE_SAYS as SAYS } from "../../services/board-agent/board-build";
import { pathOfPage, webAddress } from "../../services/board-agent/board-compare";
import { fixCount, sizeOfDesign, sizeRows, sureOf, worstRow, type PageState, type SizeRow } from "../../services/board-agent/board-compare-sizes";
import type { BoardJobView } from "../../services/board-agent/board-job-watch";

const MAX_LISTED = 6;
const many = (count: number) => (count === 1 ? "1 problem" : `${count} problems`);
/** "Tablet and Desktop have" */
const all = (rows: readonly SizeRow[], one: string, more: string) => `${rows.map((row) => row.name).join(" and ")} ${rows.length === 1 ? one : more}`;
/** What is good, only while nothing is wrong: then the list says it. What was not checked, always. */
function lead(seen: readonly SizeRow[], opens: boolean): string {
  const rows = seen.filter((row) => row.state === "rest");
  const over = seen.find((row) => row.state === "hover");
  const calm = seen.every((row) => row.problems.length === 0);
  const unread = rows.filter((row) => !row.read);
  const fits = rows.filter((row) => !row.design && row.read);
  const same = rows.filter((row) => row.design);
  const good = calm ? [`${all(same, "is", "are")} the same as the design.`, fits.length ? `${all(fits, "has", "have")} no design, and everything fits.` : "", over?.read && over.design ? "Hover is the same as the design too." : ""] : [];
  return [...good, unread.length ? `${unread.map((row) => row.name).join(" and ")} could not be checked.` : "", !over?.read ? "Hover could not be checked." : !over.design ? "The design has no hover." : "", opens ? "What opens under the mouse is not checked." : "", "Error messages are not checked."].filter(Boolean).join(" ");
}

interface Props {
  job: BoardJobView;
  compare: JobCompare;
  onGo: (agentId: string) => void;
  onCompare: (url: string) => void;
  onFix: () => void;
  /** The size and the difference the user looks at on the page. */
  shown: { mode: DeviceMode; state: PageState; pick: number | null } | null;
  onShow: (mode: DeviceMode, pick: number | null, state?: PageState) => void;
  /** What the user said, when the job goes on with another size. */
  ask?: string;
  /** Only its first line: "head" while something newer is under it, "past" when the job itself went on there. */
  fold?: "head" | "past";
}

/** "Add to project" in the thread: what the user said, how the agent is doing, and whether the page matches. */
export function BoardJobCard({ job, compare, onGo, onCompare, onFix, shown, onShow, ask, fold }: Props) {
  const { phase, name, step } = job.view;
  const { node, result } = compare;
  const go = (main = false) => <button type="button" data-main={main || undefined} onClick={() => onGo(job.agentId)}>{`Go to ${name}`}</button>;
  const card = (look: string, title: string, side: string, rest: React.ReactNode) => (
    <article className="board-turn">
      <div className="board-me"><p>{ask ?? (job.ask || "Add it to the project")}</p></div>
      <div className="board-job" data-phase={look}>
        <div role="status"><i aria-hidden="true" /><b>{title}</b><span>{side}</span></div>
        {fold ? null : rest}
      </div>
    </article>
  );

  if (fold === "past") return card("done", SAYS.done(name), job.title, null);
  if (phase !== "done" || !node) {
    const fixing = job.fixing && phase === "working" ? `Fixing ${many(job.fixing)}` : null;
    return card(phase, SAYS[phase](name), step ?? fixing ?? job.title, <>
      {phase === "done" ? <p>{`The answer of ${name} says where the page is, and what is still missing.`}</p> : null}
      {phase === "gone" ? null : <div>{go(phase === "done" || phase === "asks")}</div>}
    </>);
  }

  if (result?.state === "looking" || result?.state === "building") return card("working", "Checking 3 sizes", result.state === "looking" ? result.step : "", null);

  if (result?.state === "done") {
    const { url } = result;
    const rows = sizeRows(result, { w: job.w, h: job.h });
    const count = fixCount(rows);
    const bad = rows.reduce((sum, row) => sum + sureOf(row), 0);
    const worst = worstRow(rows);
    return card(bad ? "differs" : "done", bad ? `${bad} ${bad === 1 ? "thing" : "things"} to fix` : rows.every((row) => row.read) ? "Good at every size" : "Good where Lotus looked", pathOfPage(url), <>
      <Problems rows={rows} shown={shown} onShow={onShow} />
      <p>{lead(rows, result.hover?.opens === true)}</p>
      <div>
        {count ? <button type="button" data-main onClick={onFix}>{count === 1 ? "Fix it" : "Fix all"}</button> : <button type="button" data-main onClick={(event) => void openLink(url, { click: event })}>Open the page</button>}
        {go()}
        {shown ? null : <button type="button" data-look aria-label="Show it on the Board" title="Show it on the Board" onClick={() => onShow(worst?.mode ?? sizeOfDesign(job.w), null, worst?.state)}><Columns2 size={15} aria-hidden="true" /></button>}
      </div>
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

/** What is wrong, at every size. The numbers are those on the page. */
function Problems({ rows, shown, onShow }: { rows: readonly SizeRow[]; shown: Props["shown"]; onShow: Props["onShow"] }) {
  const [open, setOpen] = useState(false);
  const list = rows.flatMap((row) => row.problems.map((it, i) => ({ row, it, i })));
  const rest = list.length - MAX_LISTED;
  if (list.length === 0) return null;
  return (
    <ul>
      {list.slice(0, open ? undefined : MAX_LISTED).map(({ row, it, i }) => (
        <li key={`${row.mode} ${row.state} ${i}`}>
          <button type="button" aria-current={(row.mode === shown?.mode && row.state === shown.state && i === shown.pick) || undefined} title={`${row.name}: ${it.what} ${it.says}`} onClick={() => onShow(row.mode, i, row.state)}>
            <i data-guess={(it.guess && !it.asked) || undefined} aria-hidden="true">{row.from + i}</i>
            <b>{`${row.name} · ${it.what}`}{it.times > 1 ? ` ×${it.times}` : ""}</b>
            <span>{it.is && it.should ? <>{it.is}<span aria-label="should be"> → </span><strong>{it.should}</strong></> : it.says.replace(/^is /, "")}</span>
          </button>
        </li>
      ))}
      {!open && rest > 0 ? <li><button type="button" data-more onClick={() => setOpen(true)}>{`Show ${rest} more`}</button></li> : null}
    </ul>
  );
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
