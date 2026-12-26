import type { Attachment } from "@/modules/chat/domain/thread-event";
import type { ThreadState, TurnState } from "@/modules/chat/domain/thread-state";
import type { BoardAgentRunner } from "./board-agent-store";
import { askOf } from "./board-prompt";
import { parseBoardReply, type BoardDrawing } from "./board-reply";

export interface BoardTurn {
  id: string;
  requestId: string | null;
  who: BoardAgentRunner;
  ask: string;
  /** What the user sent along. */
  files: readonly Attachment[];
  /** The file it reads right now. */
  reading: string | null;
  /** Plain text of the reply: the whole answer, or the line beside a picture. */
  say: string;
  drawing: BoardDrawing | null;
  phase: "working" | "done" | "stopped" | "failed";
  error: string | null;
  startedAt: number;
}

/** Claude reads a file with a tool of its own, Codex with a command that names it. */
function readingNow(turn: TurnState): string | null {
  const item = turn.items.at(-1)?.item;
  if (item?.status !== "running") return null;
  if (item.kind === "fileRead") return item.path.split(/[\\/]/).at(-1) || null;
  if (item.kind === "command") return turn.input?.attachments?.find((a) => item.command.includes(a.path) || item.command.includes(a.name))?.name ?? null;
  return null;
}

/** A turn is read once: it is a new object only when an event changed it. */
const read = new WeakMap<TurnState, BoardTurn>();

function boardTurn(who: BoardAgentRunner, turn: TurnState): BoardTurn {
  const kept = read.get(turn);
  if (kept) return kept;
  const phase = turn.status === "interrupted" ? "stopped" : turn.status === "failed" ? "failed" : turn.status === "running" && !turn.answered ? "working" : "done";
  // Only the lead's own words: a sub-agent's reply carries `parentId`.
  const text = turn.items.flatMap(({ item }) => (item.kind === "agentMessage" && !item.parentId ? [item.text] : [])).join("\n\n");
  const reply = parseBoardReply(text, phase !== "working");
  const next: BoardTurn = {
    id: turn.id,
    requestId: turn.input?.clientRequestId ?? null,
    who,
    ask: askOf(turn.input?.text ?? ""),
    files: turn.input?.attachments ?? [],
    reading: phase === "working" ? readingNow(turn) : null,
    say: reply.say,
    drawing: reply.drawing,
    phase,
    error: turn.error,
    startedAt: turn.startedAt,
  };
  read.set(turn, next);
  return next;
}

/** One history out of the Board's threads, oldest first. A turn nobody asked for (a wake) is left out. */
export function boardTurns(threads: ReadonlyArray<{ who: BoardAgentRunner; state: ThreadState | null }>): BoardTurn[] {
  return threads
    .flatMap(({ who, state }) => (state?.turns ?? []).filter((t) => t.input).map((t) => boardTurn(who, t)))
    .sort((a, b) => a.startedAt - b.startedAt);
}
