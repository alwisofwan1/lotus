"use client";
import { useEffect, useState } from "react";
import type { Node } from "@xyflow/react";
import type { DeviceMode } from "@/lib/browser-viewport";
import type { CanvasAgentNodeData } from "../types/canvas";
import { boardAgentPanelStore, boardAgentStore } from "../services/board-agent/board-agent-store";
import { gitRisk, type GitRisk } from "../services/board-agent/board-git";
import type { BoardJobView } from "../services/board-agent/board-job-watch";
import { sizeNote, sizePages, sizeWords } from "../services/board-agent/board-size-design";
import type { BoardAgent } from "./useBoardAgent";
import type { BoardCompare } from "./useBoardCompare";

/** The page of a job at one more size: "draw" while the agent writes it, "ready" until it goes to the project, then "sent". */
export type SizeStage =
  | { state: "none" }
  | { state: "draw"; html: string }
  | { state: "ready" | "sent"; html: string; node: Node };

/** "Design this size": asks for the page at another size, and says how far it is. */
export function useSizeDesign({ boardId, cwd, open, jobs, agent, compare, nodes }: { boardId: string; cwd: string | null; /** The panel, where the warning stands. */ open: boolean; jobs: readonly BoardJobView[]; agent: BoardAgent; compare: BoardCompare; nodes: readonly Node[] }) {
  // Between its last word and its place on the Board, a page is still being drawn.
  const writing = agent.live ?? agent.landing;

  const stage = (job: BoardJobView, mode: DeviceMode): SizeStage => {
    if (writing?.size?.job.id === job.id && writing.size.mode === mode) return { state: "draw", html: writing.drawing?.shapes[0]?.text ?? "" };
    const page = sizePages(job, nodes).find((it) => it.mode === mode);
    return page ? { state: page.sent ? "sent" : "ready", node: page.node, html: String(page.node.data.text ?? "") } : { state: "none" };
  };

  // The agent changes the page it built, and that is often not committed yet. One with its own copy does not write in this folder.
  const folderOf = (job: BoardJobView) => ((nodes.find((n) => n.id === job.agentId)?.data as Partial<CanvasAgentNodeData> | undefined)?.assignedWorktreePath ? null : cwd);
  const folder = jobs.some((job) => folderOf(job) !== null && sizePages(job, nodes).some((it) => !it.sent)) ? cwd : null;
  const [checked, setChecked] = useState<{ folder: string; risk: GitRisk | null } | null>(null);
  const riskOf = (job: BoardJobView) => (folderOf(job) !== null && checked?.folder === folder ? checked?.risk ?? null : null);
  useEffect(() => {
    if (!folder) return;
    let gone = false;
    const check = () => void gitRisk(folder).then((risk) => { if (!gone) setChecked({ folder, risk }); });
    check();
    // Back from another app, where the user may have committed.
    window.addEventListener("focus", check);
    return () => { gone = true; window.removeEventListener("focus", check); };
  }, [folder]);

  const add = async (job: BoardJobView, mode: DeviceMode) => {
    if (writing) return;
    const at = folderOf(job);
    if (at) {
      // Asked again: files can change while the design waits. A warning the user has not seen holds this press.
      const risk = await gitRisk(at);
      setChecked({ folder: at, risk });
      if (risk && !(open && risk === riskOf(job))) {
        boardAgentPanelStore.setOpen(true);
        return;
      }
    }
    await compare.add(job, mode);
  };

  const ask = (job: BoardJobView, mode: DeviceMode) => {
    if (writing || !job.pageId) return;
    const again = stage(job, mode).state !== "none";
    const requestId = crypto.randomUUID();
    // Known before the message goes out: its answer must never land as a page of its own.
    boardAgentStore.patchJob(boardId, job.id, { designs: { ...job.designs, [mode]: { ...job.designs?.[mode], requestId } } });
    void agent.send(sizeWords(mode, again), [], { about: [job.pageId], note: sizeNote(mode, again), requestId });
  };

  const discard = (job: BoardJobView, mode: DeviceMode) => {
    const at = stage(job, mode);
    if (at.state === "draw") agent.stop();
    else if (at.state === "ready") agent.discard(at.node.id);
  };

  return {
    stage, ask, discard, add, riskOf,
    /** The agent is on something, so nothing new can be asked. */
    occupied: writing !== null,
    /** Why it cannot go to the project now; null when it can. */
    blocked: (job: BoardJobView): string | null => (!nodes.some((n) => n.id === job.agentId) ? `${job.view.name} is no longer on this canvas` : !job.doneAt ? `${job.view.name} is still working` : writing ? "The page is being changed" : null),
  };
}

export type SizeDesigns = ReturnType<typeof useSizeDesign>;
