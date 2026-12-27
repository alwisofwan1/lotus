"use client";
import { Columns2, TriangleAlert } from "lucide-react";
import { VIEWPORT_PRESETS } from "@/lib/browser-viewport";
import type { BoardTurnView } from "../../hooks/useBoardAgent";
import type { SizeStage } from "../../hooks/useSizeDesign";
import { SIZE_NAMES, sizeOfDesign } from "../../services/board-agent/board-compare-sizes";
import { RISK_WORDS, type GitRisk } from "../../services/board-agent/board-git";
import { sizeName } from "../../services/board-agent/board-size-design";
import { nodeRect } from "../../services/board-agent/board-shapes";

interface Props {
  turn: BoardTurnView & { size: NonNullable<BoardTurnView["size"]> };
  stage: SizeStage;
  /** Why it cannot be added now. */
  blocked: string | null;
  /** Undo in the project would be hard: said before it is added. */
  risk: GitRisk | null;
  onAdd: () => void;
  onDiscard: () => void;
  onReturn: (turnId: string) => void;
  /** Shows it over the page; null when it is there, or there is no page to show. */
  onShow: (() => void) | null;
}

/** "Design it for tablet" in the thread: how far the design is, and what to do with it. */
export function BoardSizeCard({ turn, stage, blocked, risk, onAdd, onDiscard, onReturn, onShow }: Props) {
  const { job, mode } = turn.size;
  const name = SIZE_NAMES[mode];
  const { width, height } = VIEWPORT_PRESETS[mode];
  const card = (phase: string, title: string, side: string, rest: React.ReactNode = null) => (
    <article className="board-turn">
      <div className="board-me"><p>{turn.ask}</p></div>
      <div className="board-job" data-phase={phase}>
        <div role="status"><i aria-hidden="true" /><b>{title}</b><span>{side}</span></div>
        {rest}
      </div>
    </article>
  );
  if (stage.state === "draw") return card("draw", `Drawing the ${name} design`, `${width} × ${height}`);
  if (stage.state === "ready") {
    const { w, h } = nodeRect(stage.node);
    return card("ready", `${name} design is ready`, `${Math.round(w)} × ${Math.round(h)}`, <>
      <p>{`${turn.say ? `${turn.say} ` : ""}The ${sizeName(sizeOfDesign(job.w))} design does not change.`}</p>
      {risk ? <p className="board-risk" role="alert"><TriangleAlert size={13} aria-hidden="true" />{RISK_WORDS[risk]}</p> : null}
      <div>
        <button type="button" data-main disabled={blocked !== null} title={blocked ?? undefined} onClick={onAdd}>Add to project</button>
        <button type="button" onClick={onDiscard}>Discard</button>
        {onShow ? <button type="button" data-look aria-label="Show it on the page" title="Show it on the page" onClick={onShow}><Columns2 size={15} aria-hidden="true" /></button> : null}
      </div>
    </>);
  }
  if (stage.state === "sent") return card("done", `${name} design`, `Sent to ${job.agentName}`);
  if (turn.phase === "failed") return card("stopped", `No ${name} design`, "", <p role="alert">{turn.error ? `That did not work: ${turn.error}` : "That did not work. Ask for it again."}</p>);
  if (turn.phase === "stopped") return card("stopped", `${name} design`, "Stopped");
  if (!turn.drawing) return card("stopped", `No ${name} design`, "", <p>{turn.say || "The agent sent no page. Ask for it again."}</p>);
  return card("stopped", `${name} design`, turn.status === "undone" ? "Discarded" : turn.canReturn ? "Earlier version" : "No longer on the board", turn.canReturn ? <div><button type="button" onClick={() => onReturn(turn.id)}>Bring back</button></div> : null);
}
