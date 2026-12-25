import { buildSessionRecord, type CanvasSessionRecord } from "./session-record";
import type { CanvasSessionStore } from "./session-store";

export interface CaptureInput {
  store: CanvasSessionStore;
  projectId: string;
  nodeId: string;
  /** The id the CLI uses for the conversation. */
  providerSessionId: string;
  /**
   * The CLI said this id itself (its Stop hook). Without it the id is a guess from a new file in the
   * transcript folder, and two agents in one folder can guess the same one.
   */
  exact?: boolean;
  runner?: string;
  cwd: string;
  worktreePath?: string | null;
  agentName?: string;
  now?: number;
}

export type CaptureOutcome =
  | { kind: "recorded"; session: CanvasSessionRecord }
  | { kind: "unchanged"; session: CanvasSessionRecord }
  /** A guess that belongs to another node: the caller must keep looking. */
  | { kind: "claimed-elsewhere"; providerSessionId: string };

/** Keep a row for the conversation a node is in, so it has a title. Safe to run twice with one id. */
export async function recordCapturedSession(input: CaptureInput): Promise<CaptureOutcome> {
  const { store, projectId, nodeId, providerSessionId } = input;
  const known = (await store.list(projectId)).find((s) => s.providerSessionId === providerSessionId);
  if (known) {
    return input.exact || known.nodeId === nodeId
      ? { kind: "unchanged", session: known }
      : { kind: "claimed-elsewhere", providerSessionId };
  }

  const session = buildSessionRecord({
    projectId,
    nodeId,
    providerSessionId,
    runner: input.runner,
    cwd: input.cwd,
    worktreePath: input.worktreePath,
    agentName: input.agentName,
    now: input.now,
  });
  try {
    await store.upsert(session);
  } catch (error) {
    // The unique index refused it: another write for this id won the race.
    if (input.exact) throw error;
    return { kind: "claimed-elsewhere", providerSessionId };
  }
  return { kind: "recorded", session };
}
