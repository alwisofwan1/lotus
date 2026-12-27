"use client";
import { useSyncExternalStore } from "react";
import type { Edge, Node } from "@xyflow/react";
import type { BoardJob } from "./board-build";

/** The agents that can draw on a Board. */
export const BOARD_AGENTS = ["claude", "codex"] as const;
export type BoardAgentRunner = (typeof BOARD_AGENTS)[number];
export const BOARD_AGENT_NAME: Record<BoardAgentRunner, string> = { claude: "Claude", codex: "Codex" };

/** Shapes that left the Board and can come back as they were. */
export interface BoardShelf {
  nodes: Node[];
  edges: Edge[];
}

/** What became of a drawing. See board-versions.ts. */
export interface BoardTurnRecord {
  /** Its shapes on the Board; none while it is on the shelf. */
  ids: string[];
  /** "discarded": the user undid it. */
  state: "drawn" | "discarded";
  /** The drawings it changed. */
  from?: string[];
  shelf?: BoardShelf;
  /** Its changes did not fit the page: nothing was drawn. */
  unfit?: true;
  /** The user's own shapes it took the place of. */
  took?: BoardShelf;
}

/** A model the user picked. `label` is what people call it, with its reasoning effort. */
export interface BoardModelPick {
  model: string;
  label: string;
  effort: string | null;
}

/** One Board's conversation: a Chat thread per agent (a thread cannot change agent), and what each drawing became. */
export interface BoardConversation {
  runner: BoardAgentRunner;
  threads: Partial<Record<BoardAgentRunner, string>>;
  /** None: the agent's own default. */
  models?: Partial<Record<BoardAgentRunner, BoardModelPick>>;
  /** What each thread runs on now. A pick reaches its thread with the next message. */
  applied?: Partial<Record<BoardAgentRunner, BoardModelPick>>;
  /** In the order they were drawn. */
  turns: Record<string, BoardTurnRecord>;
  /** What was selected when the last message went out: what "selection" means in its reply. */
  selection?: string[];
  /** Pages that went to a coding agent, oldest first. */
  jobs?: BoardJob[];
}

const KEY = "lotus-board-agent-v1";
const LAST_RUNNER_KEY = "lotus-board-agent-runner-v1";
const LAST_MODELS_KEY = "lotus-board-agent-models-v1";
const MAX_JOBS = 30;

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
/** A Board nobody asked anything on yet starts with the agent and the models used last. One object, so React sees no change. */
function freshConversation(): BoardConversation {
  if (fresh) return fresh;
  let runner: BoardAgentRunner = "claude";
  try {
    if (localStorage.getItem(LAST_RUNNER_KEY) === "codex") runner = "codex";
  } catch {
    /* Blocked storage: Claude. */
  }
  let models: BoardConversation["models"];
  try {
    models = (JSON.parse(localStorage.getItem(LAST_MODELS_KEY) ?? "null") as BoardConversation["models"] | null) ?? undefined;
  } catch {
    /* Each agent's default. */
  }
  return (fresh = { runner, threads: {}, turns: {}, ...(models ? { models } : {}) });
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
  setModel(boardId: string, runner: BoardAgentRunner, pick: BoardModelPick): void {
    const models = { ...boardAgentStore.get(boardId).models, [runner]: pick };
    try {
      localStorage.setItem(LAST_MODELS_KEY, JSON.stringify(models));
    } catch {
      /* Only the default for the next Board is lost. */
    }
    fresh = null;
    boardAgentStore.update(boardId, (c) => ({ ...c, models }));
  },
  /** Adds a job, or puts its new state in its place. */
  setJob(boardId: string, job: BoardJob): void {
    boardAgentStore.update(boardId, (c) => {
      const jobs = c.jobs ?? [];
      return { ...c, jobs: jobs.some((j) => j.id === job.id) ? jobs.map((j) => (j.id === job.id ? job : j)) : [...jobs, job].slice(-MAX_JOBS) };
    });
  },
  patchJob(boardId: string, jobId: string, patch: Partial<BoardJob>): void {
    const job = boardAgentStore.get(boardId).jobs?.find((j) => j.id === jobId);
    if (job) boardAgentStore.setJob(boardId, { ...job, ...patch });
  },
  /** The jobs that are not done, of every Board. */
  openJobs: (): [string, BoardJob][] => Object.entries(all()).flatMap(([boardId, c]) => (c.jobs ?? []).filter((j) => !j.doneAt).map((j): [string, BoardJob] => [boardId, j])),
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
  /** The agent is at work. */
  attention: boolean;
  /** Files dropped on the Board, for the composer to take. */
  dropped: readonly string[];
}

const CLOSED: BoardAgentPanelState = { boardId: null, open: false, attention: false, dropped: [] };
let panel = CLOSED;
const panelListeners = new Set<() => void>();
const setPanel = (patch: Partial<BoardAgentPanelState>) => {
  const next = { ...panel, ...patch };
  if (next.boardId === panel.boardId && next.open === panel.open && next.attention === panel.attention && next.dropped === panel.dropped) return;
  panel = next;
  panelListeners.forEach((listener) => listener());
};

export const boardAgentPanelStore = {
  get: () => panel,
  /** A Board came into Focus: its panel starts closed. */
  enter: (boardId: string) => setPanel({ ...CLOSED, boardId }),
  leave: (boardId: string) => { if (panel.boardId === boardId) setPanel(CLOSED); },
  setOpen: (open: boolean) => { if (panel.boardId) setPanel({ open }); },
  toggle: () => { if (panel.boardId) setPanel({ open: !panel.open }); },
  setAttention: (attention: boolean) => setPanel({ attention }),
  /** Documents dropped while the panel is closed open it. False when no Board is in Focus. */
  drop: (paths: readonly string[]): boolean => {
    if (!panel.boardId) return false;
    setPanel({ open: true, dropped: paths });
    return true;
  },
  takeDropped: (): readonly string[] => {
    const { dropped } = panel;
    setPanel({ dropped: CLOSED.dropped });
    return dropped;
  },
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
