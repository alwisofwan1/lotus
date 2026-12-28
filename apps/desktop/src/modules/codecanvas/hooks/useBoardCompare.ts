"use client";
import { useEffect } from "react";
import type { Node } from "@xyflow/react";
import type { DeviceMode } from "@/lib/browser-viewport";
import { browserPreviewReachable } from "@/lib/tauri/browser-preview";
import { agentDeliveryQueue, deliverToAgent } from "../services/canvas-agent-delivery";
import { createAgentMessagingDeps } from "../services/canvas-agent-messaging";
import { boardThread, savePage } from "../services/board-agent/board-agent-chat";
import { boardAgentStore } from "../services/board-agent/board-agent-store";
import { fixAsk } from "../services/board-agent/board-compare";
import { fixCount, hoverLines, sizeLines, sizeRows } from "../services/board-agent/board-compare-sizes";
import { nodeRect } from "../services/board-agent/board-shapes";
import { boardCompareStore, designKey, doneOf, useCompared, useShownCompare, type Compared } from "../services/board-agent/board-compare-store";
import { endedJustNow, workAgain, type BoardJobView } from "../services/board-agent/board-job-watch";
import { pageFile } from "../services/board-agent/board-page-dom";
import { isPageNode } from "../services/board-agent/board-page-draw";
import { sentPages, sizeAsk, sizePages } from "../services/board-agent/board-size-design";

const KNOCK_MS = 2_500;

export interface JobCompare {
  /** The design on the Board; without it there is nothing to compare with. */
  node: Node | null;
  result: Compared | undefined;
}

/** "Lotus compares the result with this frame": starts by itself when the agent is done, and sends back what is not the same. */
export function useBoardCompare({ boardId, cwd, jobs, nodes }: { boardId: string; cwd: string | null; jobs: readonly BoardJobView[]; nodes: readonly Node[] }) {
  const results = useCompared();
  const shown = useShownCompare();

  const of = (job: BoardJobView): JobCompare => {
    const node = nodes.find((n) => n.id === job.pageId && isPageNode(n)) ?? null;
    const result = results.get(job.id);
    // The design changed since: that answer is about another one.
    return { node, result: result?.state === "done" && node && result.of !== designKey(node, sentPages(job, nodes)) ? undefined : result };
  };

  const start = (job: BoardJobView, url: string) => {
    const { node } = of(job);
    if (!node) return;
    if (url !== job.url) boardAgentStore.patchJob(boardId, job.id, { url });
    boardCompareStore.start(boardId, job, node, url, cwd, sentPages(job, nodes));
  };

  // Done while Lotus was open: compare it now. An older job waits for the user to ask.
  useEffect(() => {
    for (const job of jobs) if (job.doneAt && job.url && (results.get(job.id)?.state ?? "building") === "building" && endedJustNow(job.id)) start(job, job.url);
  });

  // The app is not running yet: look again until it is.
  const waits = jobs.find((job) => job.doneAt && results.get(job.id)?.state === "off");
  const door = waits ? results.get(waits.id)!.url : null;
  const waitsId = waits?.id;
  useEffect(() => {
    if (!door || !waitsId) return;
    let live = true;
    const timer = setInterval(() => void browserPreviewReachable(door).then((answer) => {
      if (live && answer === "ok") boardCompareStore.forget(waitsId);
    }), KNOCK_MS);
    return () => { live = false; clearInterval(timer); };
  }, [door, waitsId]);

  // Another Board, or none: nothing to show it on.
  useEffect(() => () => boardCompareStore.hide(), []);

  /** The designs of a job as files for the agent: the first one, then those that are in the project. */
  const files = async (job: BoardJobView, node: Node) => {
    const { threads, runner } = boardAgentStore.get(boardId);
    const thread = threads[runner] ?? threads.claude ?? threads.codex ?? (await boardThread(boardId, runner, cwd));
    return async (page: Node) => {
      const { w, h } = nodeRect(page);
      const title = page === node ? job.title : String(page.data.areaLabel ?? job.title);
      return { w: Math.round(w), h: Math.round(h), file: await savePage(thread, title, pageFile(title, String(page.data.text ?? ""))) };
    };
  };

  /** "Add to project" of a page at one more size: the agent that built the page gets it. */
  const add = async (job: BoardJobView, mode: DeviceMode): Promise<void> => {
    const { node } = of(job);
    const page = sizePages(job, nodes).find((it) => it.mode === mode)?.node;
    if (!node || !page || !job.doneAt || !nodes.some((n) => n.id === job.agentId)) return;
    const file = await files(job, node);
    const others = [];
    for (const it of [node, ...sentPages(job, nodes).filter((it) => it.mode !== mode).map((it) => it.node)]) others.push(await file(it));
    deliverToAgent(job.agentId, sizeAsk(job, job.url, await file(page), others), createAgentMessagingDeps(), agentDeliveryQueue);
    workAgain(job.id);
    boardAgentStore.patchJob(boardId, job.id, { since: Date.now(), doneAt: undefined, fixing: undefined, designs: { ...job.designs, [mode]: { ...job.designs![mode]!, sentAt: Date.now() } } });
    boardCompareStore.building(job.id);
  };

  const fix = async (job: BoardJobView): Promise<void> => {
    const { node, result } = of(job);
    if (!node || result?.state !== "done") return;
    const rows = sizeRows(result, nodeRect(node));
    const count = fixCount(rows);
    if (count === 0) return;
    const file = await files(job, node);
    const others = [];
    for (const it of sentPages(job, nodes)) others.push(await file(it.node));
    const { width: w, view: h } = result.design.page;
    deliverToAgent(job.agentId, fixAsk({ title: job.title, w, h }, (await file(node)).file, result.url, result.differences, sizeLines(rows), others, hoverLines(rows)), createAgentMessagingDeps(), agentDeliveryQueue);
    workAgain(job.id);
    boardAgentStore.patchJob(boardId, job.id, { since: Date.now(), doneAt: undefined, fixing: count });
    boardCompareStore.forget(job.id);
  };

  const shownJob = shown ? jobs.find((job) => job.id === shown.jobId) : undefined;
  const open = shownJob ? of(shownJob) : null;
  const seen = doneOf(open?.result);
  return {
    of,
    start,
    fix,
    add,
    shown: shown && shownJob && open?.node && seen ? { ...shown, job: shownJob, node: open.node, result: seen, rows: sizeRows(seen, nodeRect(open.node)), busy: open.result?.state === "looking" || open.result?.state === "building", building: open.result?.state === "building" } : null,
  };
}

export type BoardCompare = ReturnType<typeof useBoardCompare>;
