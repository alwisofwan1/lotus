"use client";
import { memo } from "react";
import type { BoardTurnStatus, BoardTurnView } from "../../hooks/useBoardAgent";
import { inBoardCoordinates } from "../../services/board-agent/board-draw";
import { BoardPicture } from "./BoardPicture";

const STATUS: Partial<Record<NonNullable<BoardTurnStatus>, string>> = { "on-board": "On the board", changed: "Changed later", discarded: "Discarded", stopped: "Stopped" };

interface Props {
  turn: BoardTurnView;
  newest: boolean;
  onSettle: (turnId: string, keep: boolean) => void;
  onPick: (turn: BoardTurnView) => void;
  onPoint: (ids: readonly string[]) => void;
}

/** One question and what came of it: a picture with one line, or plain words. A settled picture folds to a row. */
export const BoardAgentTurn = memo(function BoardAgentTurn({ turn, newest, onSettle, onPick, onPoint }: Props) {
  const { drawing, phase, status } = turn;
  const working = phase === "working";
  const pictured = drawing !== null && (working || drawing.shapes.length > 0);
  const folded = pictured && !working && status !== "waiting" && status !== null;
  const frame = drawing && !inBoardCoordinates(drawing) && drawing.w && drawing.h ? { x: 0, y: 0, w: drawing.w, h: drawing.h } : null;
  const words = folded ? (status ? STATUS[status] : null) : turn.say;
  return (
    <article className="board-turn" data-folded={folded || undefined} data-old={!newest || undefined} data-gone={status === "discarded" || status === "stopped" || status === "changed" || undefined}>
      <h4>{turn.ask}</h4>
      {pictured ? (
        <button
          type="button"
          className="board-turn-picture"
          aria-label={`Select ${drawing.title} on the board`}
          disabled={turn.ids.length === 0}
          onClick={() => onPick(turn)}
          onPointerEnter={() => onPoint(turn.ids)}
          onPointerLeave={() => onPoint([])}
          onFocus={() => onPoint(turn.ids)}
          onBlur={() => onPoint([])}
        >
          <BoardPicture shapes={drawing.shapes} frame={frame} />
        </button>
      ) : null}
      {words ? <p>{words}</p> : null}
      {working && !pictured && !turn.say ? <p className="board-turn-thinking">Thinking</p> : null}
      {phase === "stopped" && !pictured ? <p>Stopped</p> : null}
      {phase === "failed" ? <p role="alert">{turn.error ? `That did not work: ${turn.error}` : "That did not work. Send it again."}</p> : null}
      {phase === "done" && !pictured && !turn.say ? <p>Nothing was drawn. Try other words.</p> : null}
      {status === "waiting" ? (
        <div className="board-turn-actions">
          <button type="button" className="board-turn-apply" onClick={() => onSettle(turn.id, true)}>Apply</button>
          <button type="button" onClick={() => onSettle(turn.id, false)}>Discard</button>
        </div>
      ) : null}
    </article>
  );
});
