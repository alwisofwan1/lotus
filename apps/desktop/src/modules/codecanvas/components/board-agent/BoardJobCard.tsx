"use client";
import type { JobPhase } from "../../services/board-agent/board-build";
import type { BoardJobView } from "../../services/board-agent/board-job-watch";

const SAYS: Record<JobPhase, (name: string) => string> = {
  sent: (name) => `Sent to ${name}`,
  working: (name) => `${name} is adding it`,
  asks: (name) => `${name} needs your answer`,
  done: (name) => `${name} is done`,
  stopped: (name) => `${name} is not working on it`,
  gone: (name) => `${name} is no longer on this canvas`,
};

/** "Add to project" in the thread: what the user said, and how the agent is doing. */
export function BoardJobCard({ job, onGo }: { job: BoardJobView; onGo: (agentId: string) => void }) {
  const { phase, name, step } = job.view;
  return (
    <article className="board-turn">
      <div className="board-me"><p>{job.ask || "Add it to the project"}</p></div>
      <div className="board-job" data-phase={phase}>
        <div role="status"><i aria-hidden="true" /><b>{SAYS[phase](name)}</b><span>{step ?? job.title}</span></div>
        {phase === "done" ? <p>{`The answer of ${name} says where the page is, and what is still missing.`}</p> : null}
        {phase === "gone" ? null : <div><button type="button" data-main={phase === "done" || phase === "asks" || undefined} onClick={() => onGo(job.agentId)}>{`Go to ${name}`}</button></div>}
      </div>
    </article>
  );
}
