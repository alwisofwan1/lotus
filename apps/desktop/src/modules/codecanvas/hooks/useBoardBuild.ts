"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Node } from "@xyflow/react";
import { useAgentStatusSnapshots } from "./useAgentStatusSnapshots";
import { agentDeliveryQueue, deliverToAgent } from "../services/canvas-agent-delivery";
import { createAgentMessagingDeps } from "../services/canvas-agent-messaging";
import { boardThread, savePage } from "../services/board-agent/board-agent-chat";
import { boardAgentStore } from "../services/board-agent/board-agent-store";
import { buildAsk, buildersOn, defaultBuilder, newBuilderOf, type BoardBuilder, type BuilderId, type NewBuilder } from "../services/board-agent/board-build";
import { gitRisk, type GitRisk } from "../services/board-agent/board-git";
import { agentStateRegistry } from "../services/narration/agent-state-registry";
import { pageFile } from "../services/board-agent/board-page-dom";
import { nodeRect } from "../services/board-agent/board-shapes";

/** What the canvas does for "Add to project". */
export interface BoardCrew {
  /** Opens a new agent beside the Board with this as its first message. Null when there is no room. */
  open: (runner: NewBuilder, ask: string) => { id: string; name: string } | null;
  /** Goes to an agent, wherever it is on the canvas. */
  go: (agentId: string) => void;
}

const LAST_KEY = "lotus-board-builder-v1";
function lastBuilder(): BuilderId | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

/** "Add to project": which page, who builds it, and sending it. */
export function useBoardBuild({ boardId, cwd, page, nodes, crew }: { boardId: string; cwd: string | null; page: Node | null; nodes: readonly Node[]; crew: BoardCrew }) {
  const live = useAgentStatusSnapshots();
  const [pageId, setPageId] = useState<string | null>(null);
  const [picked, setPicked] = useState(lastBuilder);
  const [problem, setProblem] = useState<string | null>(null);
  const here = useMemo(() => buildersOn(nodes, live, (paneId) => (paneId ? agentStateRegistry.get(paneId) : undefined)), [nodes, live]);
  const builder: BoardBuilder = defaultBuilder(here, picked, boardAgentStore.get(boardId).runner);
  // Another selection, and it is about something else.
  const adding = page !== null && page.id === pageId;

  // An agent with its own copy does not write in this folder.
  const folder = adding && !builder.ownCopy ? cwd : null;
  const [checked, setChecked] = useState<{ folder: string; risk: GitRisk | null } | null>(null);
  const risk = folder && checked?.folder === folder ? checked.risk : null;
  const sending = useRef(false);
  useEffect(() => {
    if (!folder) return;
    let gone = false;
    const check = () => void gitRisk(folder).then((found) => { if (!gone) setChecked({ folder, risk: found }); });
    check();
    // Back from another app, where the user may have committed.
    window.addEventListener("focus", check);
    return () => { gone = true; window.removeEventListener("focus", check); };
  }, [folder]);

  const pick = useCallback((id: BuilderId) => {
    setPicked(id);
    try {
      localStorage.setItem(LAST_KEY, id);
    } catch {
      /* Only the default for the next page is lost. */
    }
  }, []);
  const start = useCallback(() => { setProblem(null); setPageId(page?.id ?? null); }, [page]);
  const cancel = useCallback(() => setPageId(null), []);

  /** Sends it. False when it did not go out; the composer keeps the words then. */
  const add = async (ask: string): Promise<boolean> => {
    if (!page || !adding || sending.current) return false;
    sending.current = true;
    setProblem(null);
    const { w, h } = nodeRect(page);
    const title = String(page.data.areaLabel ?? "Page");
    const job = { pageId: page.id, title, w: Math.round(w), h: Math.round(h), ask: ask.trim() };
    try {
      if (folder) {
        // Asked again: files can change while the composer is open. A warning the user has not seen holds this press.
        const now = await gitRisk(folder);
        setChecked({ folder, risk: now });
        if (now && now !== risk) return false;
      }
      const { threads, runner } = boardAgentStore.get(boardId);
      const thread = threads[runner] ?? threads.claude ?? threads.codex ?? (await boardThread(boardId, runner, cwd));
      const words = buildAsk(job, await savePage(thread, title, pageFile(title, String(page.data.text ?? ""))));
      const fresh = newBuilderOf(builder.id);
      const agent = fresh ? crew.open(fresh, words) : { id: builder.id, name: builder.name };
      if (!agent) throw new Error("There is no room for a new agent on this canvas.");
      if (!fresh) deliverToAgent(agent.id, words, createAgentMessagingDeps(), agentDeliveryQueue);
      boardAgentStore.setJob(boardId, { ...job, id: crypto.randomUUID(), agentId: agent.id, agentName: agent.name, at: Date.now() });
      setPageId(null);
      return true;
    } catch (error) {
      setProblem(`It was not sent: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    } finally {
      sending.current = false;
    }
  };

  // The agent works in the folder of the project; a page file of this computer is not on another machine.
  return { possible: cwd !== null, adding, here, builder, risk, problem, pick, start, cancel, add };
}

export type BoardBuild = ReturnType<typeof useBoardBuild>;
