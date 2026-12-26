"use client";
import { useSyncExternalStore } from "react";

/** The agents that can draw on a Board. */
export const BOARD_AGENTS = ["claude", "codex"] as const;
export type BoardAgentRunner = (typeof BOARD_AGENTS)[number];
export const BOARD_AGENT_NAME: Record<BoardAgentRunner, string> = { claude: "Claude", codex: "Codex" };

/** What became of a drawing. `batchId` is its draft while it waits for Apply or Discard. */
export interface BoardTurnRecord {
  batchId: string;
  ids: string[];
  state: "drawn" | "discarded";
}

/** One Board's conversation: a Chat thread per agent (a thread cannot change agent), and what each drawing became. */
export interface BoardConversation {
  runner: BoardAgentRunner;
  threads: Partial<Record<BoardAgentRunner, string>>;
  /** In the order they were drawn. */
  turns: Record<string, BoardTurnRecord>;
  /** What was selected when the last message went out: what "selection" means in its reply. */
  selection?: string[];
}

const KEY = "lotus-board-agent-v1";
const LAST_RUNNER_KEY = "lotus-board-agent-runner-v1";

let cache: Record<string, BoardConversation> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function all(): Record<string, BoardConversation> {
  if (cache) return cache;
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, BoardConversation>) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function save(next: Record<string, BoardConversation>) {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* Storage is full or blocked: the conversation still works until the app closes. */
  }
  emit();
}

let fresh: BoardConversation | null = null;
/** A Board nobody asked anything on yet starts with the agent used last. One object, so React sees no change. */
function freshConversation(): BoardConversation {
  if (fresh) return fresh;
  let runner: BoardAgentRunner = "claude";
  try {
    if (localStorage.getItem(LAST_RUNNER_KEY) === "codex") runner = "codex";
  } catch {
    /* Blocked storage: Claude. */
  }
  return (fresh = { runner, threads: {}, turns: {} });
}

export const boardAgentStore = {
  get: (boardId: string): BoardConversation => all()[boardId] ?? freshConversation(),
  update(boardId: string, change: (conversation: BoardConversation) => BoardConversation): void {
    save({ ...all(), [boardId]: change(boardAgentStore.get(boardId)) });
  },
  setRunner(boardId: string, runner: BoardAgentRunner): void {
    try {
      localStorage.setItem(LAST_RUNNER_KEY, runner);
    } catch {
      /* Only the default for the next Board is lost. */
    }
    fresh = null;
    boardAgentStore.update(boardId, (c) => ({ ...c, runner }));
  },
  recordTurn(boardId: string, turnId: string, record: BoardTurnRecord): void {
    boardAgentStore.update(boardId, (c) => ({ ...c, turns: { ...c.turns, [turnId]: record } }));
  },
  /** Forgets a deleted Board and returns its threads, for the caller to delete. */
  drop(boardId: string): string[] {
    const { [boardId]: gone, ...rest } = all();
    if (!gone) return [];
    save(rest);
    return Object.values(gone.threads);
  },
  /** Reads storage again. For tests. */
  reset(): void {
    cache = null;
    fresh = null;
    emit();
  },
};

export function useBoardConversation(boardId: string): BoardConversation {
  return useSyncExternalStore(subscribe, () => boardAgentStore.get(boardId), freshConversation);
}

/** The panel of the Board in Focus: the tool rail's button and the panel are far apart in the tree. */
export interface BoardAgentPanelState {
  boardId: string | null;
  open: boolean;
  /** The agent is drawing, or a drawing waits for Apply. */
  attention: boolean;
}

const CLOSED: BoardAgentPanelState = { boardId: null, open: false, attention: false };
let panel = CLOSED;
const panelListeners = new Set<() => void>();
const setPanel = (patch: Partial<BoardAgentPanelState>) => {
  const next = { ...panel, ...patch };
  if (next.boardId === panel.boardId && next.open === panel.open && next.attention === panel.attention) return;
  panel = next;
  panelListeners.forEach((listener) => listener());
};

export const boardAgentPanelStore = {
  get: () => panel,
  /** A Board came into Focus: its panel starts closed. */
  enter: (boardId: string) => setPanel({ boardId, open: false, attention: false }),
  leave: (boardId: string) => { if (panel.boardId === boardId) setPanel(CLOSED); },
  setOpen: (open: boolean) => { if (panel.boardId) setPanel({ open }); },
  toggle: () => { if (panel.boardId) setPanel({ open: !panel.open }); },
  setAttention: (attention: boolean) => setPanel({ attention }),
};

export function useBoardAgentPanel(): BoardAgentPanelState {
  return useSyncExternalStore(
    (listener) => {
      panelListeners.add(listener);
      return () => void panelListeners.delete(listener);
    },
    boardAgentPanelStore.get,
    () => CLOSED,
  );
}
