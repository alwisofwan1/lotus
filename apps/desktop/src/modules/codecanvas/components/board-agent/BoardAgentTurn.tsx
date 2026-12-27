"use client";
import { memo } from "react";
import type { BoardTurnView } from "../../hooks/useBoardAgent";
import { pageStep } from "../../services/board-agent/board-page";
import { isDrawn } from "../../services/board-agent/board-reply";
import type { BoardShape } from "../../services/board-agent/board-shapes";
import { BoardFile } from "./BoardFile";
import { BoardPicture } from "./BoardPicture";

interface Props {
  turn: BoardTurnView;
  onUndo: (turnId: string) => void;
  onReturn: (turnId: string) => void;
  onPeek: (turnId: string | null) => void;
  onPick: (turn: BoardTurnView) => void;
  onPoint: (ids: readonly string[]) => void;
}

const PAGE_SHEET: BoardShape[] = [{ k: "page", x: 0, y: 0, w: 340, h: 520 }];

function stepOf({ drawing, reading }: BoardTurnView): string {
  if (drawing?.kind === "edit") return "Changing the page";
  if (drawing?.kind === "page") return pageStep(drawing.shapes[0]?.text ?? "");
  if (drawing) return drawing.count ? `Drawing ${Math.min(drawing.shapes.length + 1, drawing.count)} of ${drawing.count}` : "Drawing";
  return reading ? `Reading ${reading}` : "Thinking";
}

function labelOf({ version, status, files, current, drawing }: BoardTurnView): string {
  if (status === "gone") return "No longer on the board";
  if (status === "stopped") return "Stopped";
  if (status === "expired") return version ? `Version ${version}, too old to bring back` : "Too old to bring back";
  const page = Boolean(drawing?.kind);
  const name = version ? `Version ${version}` : status === "on-board" ? (page ? "Live on the board" : "On the board") : page ? "Page" : "Drawing";
  if (version && status === "on-board" && !current) return `${name}, on the board`;
  if (status === "undone") return `${name}, undone`;
  const source = files.find((f) => f.kind === "file");
  return !version && source ? `From ${source.name}` : name;
}

/** What the user said, and the answer: words, and the drawing. Only the newest drawing is large; the others are a row. */
export const BoardAgentTurn = memo(function BoardAgentTurn({ turn, onUndo, onReturn, onPeek, onPick, onPoint }: Props) {
  const { drawing, phase, status } = turn;
  const pictured = phase !== "working" && drawing !== null && isDrawn(drawing) && status !== null && status !== "unfit";
  const page = Boolean(drawing?.kind);
  // An edit carries no picture of its own.
  const picture = drawing?.shapes.length ? drawing.shapes : PAGE_SHEET;
  const onBoard = status === "on-board";
  const point = (on: boolean) => {
    if (onBoard) onPoint(on ? turn.ids : []);
    else if (turn.canReturn) onPeek(on ? turn.id : null);
  };
  const events = {
    disabled: !onBoard && !turn.canReturn,
    onClick: () => (onBoard ? onPick(turn) : onReturn(turn.id)),
    onPointerEnter: () => point(true),
    onPointerLeave: () => point(false),
    onFocus: () => point(true),
    onBlur: () => point(false),
  };
  return (
    <article className="board-turn">
      <div className="board-me">
        {turn.files.map((file) => <BoardFile key={file.path} file={file} />)}
        <p>{turn.ask}</p>
      </div>
      {phase === "working" ? <p className="board-step">{stepOf(turn)}</p> : null}
      {turn.say && status !== "unfit" ? <p className="board-say">{turn.say}</p> : null}
      {pictured && turn.current ? (
        <div className="board-drawing">
          {page ? null : <button type="button" className="board-turn-picture" aria-label={`Select ${drawing.title} on the board`} {...events}><BoardPicture shapes={drawing.shapes} /></button>}
          <div className="board-drawing-foot">
            {page ? <button type="button" className="board-page-link" aria-label={`Select the page: ${labelOf(turn)}`} {...events}>{labelOf(turn)}</button> : <span>{labelOf(turn)}</span>}
            {turn.canUndo ? <button type="button" onClick={() => onUndo(turn.id)}>Undo</button> : null}
          </div>
        </div>
      ) : null}
      {pictured && !turn.current ? (
        <button type="button" className="board-version" {...events}>
          <BoardPicture shapes={picture} />
          <span>{labelOf(turn)}</span>
          {turn.canReturn ? <em>Bring back</em> : null}
        </button>
      ) : null}
      {phase === "stopped" && !pictured ? <p className="board-step-still">Stopped</p> : null}
      {phase === "failed" ? <p role="alert">{turn.error ? `That did not work: ${turn.error}` : "That did not work. Send it again."}</p> : null}
      {status === "unfit" ? <p className="board-step-still">That change did not fit the page, so nothing changed. Ask again, or pick the part first.</p> : null}
      {phase === "done" && !pictured && !turn.say && status !== "unfit" ? <p className="board-step-still">Nothing was drawn. Try other words.</p> : null}
    </article>
  );
});
