"use client";
import { useSyncExternalStore } from "react";
import type { Node } from "@xyflow/react";
import { browserPreviewReachable } from "@/lib/tauri/browser-preview";
import type { DeviceMode } from "@/lib/browser-viewport";
import type { BoardJob } from "./board-build";
import { comparePages, isOtherPage, pathOfPage, type Difference, type SeenPage } from "./board-compare";
import { sizeOfDesign, sizeProblems, sizeRows, sizesToCheck, worstRow, type PageState, type SizeLook } from "./board-compare-sizes";
import { compareHover, type HoverLook } from "./board-compare-hover";
import { designAddress, inTurn, lookAt } from "./board-look";
import { nodeRect } from "./board-shapes";
import type { SizePage } from "./board-size-design";

/** One side: what was measured, and its picture as object URLs from the top down. */
export interface Side {
  page: SeenPage;
  pictures: string[];
}
export type Compared =
  /** `was`: the answer before this one, which stays on screen until then. */
  | { state: "looking"; url: string; step: string; was?: Done }
  /** The agent adds one more size; the answer before stays on screen. */
  | { state: "building"; url: string; was: Done }
  /** Nothing listens at the address yet. */
  | { state: "off"; url: string }
  | { state: "problem"; url: string; says: string }
  | Done;
interface Done { state: "done"; url: string; of: string; differences: Difference[]; design: Side; code: Side; sizes: SizeLook[]; /** Null when it could not be read. */ hover: HoverLook | null }

/** What was compared: another design since then makes the answer old. */
export const designKey = (node: Node, others: readonly SizePage[] = []): string => JSON.stringify([node, ...others.map((it) => it.node)].map((it) => {
  const { w, h } = nodeRect(it);
  return [Math.round(w), Math.round(h), it.data.text];
}));

let results: ReadonlyMap<string, Compared> = new Map();
/** `pick`: the difference the user looks at, of those at this size. */
let showing: { jobId: string; mode: DeviceMode; state: PageState; pick: number | null } | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** The answer one can see: also while Lotus compares again. */
export const doneOf = (it: Compared | null | undefined): Done | undefined => (it?.state === "done" ? it : it?.state === "looking" || it?.state === "building" ? it.was : undefined);
const picturesOf = (it: Done) => [it.design, it.code, ...it.sizes, ...it.sizes.flatMap((size) => size.design ?? []), ...(it.hover ? [it.hover.design, it.hover.code] : [])].flatMap((side) => side.pictures);
function put(jobId: string, next: Compared | null) {
  const was = doneOf(results.get(jobId));
  if (was && was !== doneOf(next)) picturesOf(was).forEach((url) => URL.revokeObjectURL(url));
  const all = new Map(results);
  if (next) all.set(jobId, next);
  else all.delete(jobId);
  results = all;
  if (showing?.jobId === jobId && !doneOf(next)) showing = null;
  tell();
}

/** Whatever hangs, the next comparison gets its turn. */
const ALL_MS = 60_000;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const samePath = (a: string, b: string) => pathOfPage(a).replace(/\/$/, "") === pathOfPage(b).replace(/\/$/, "");

async function compare(boardId: string, job: BoardJob, node: Node, url: string, cwd: string | null, others: readonly SizePage[]): Promise<Compared> {
  if ((await browserPreviewReachable(url)) !== "ok") return { state: "off", url };
  const html = String(node.data.text ?? "");
  const rect = nodeRect(node);
  const [w, h] = [Math.round(rect.w), Math.round(rect.h)];
  // A mouse is for a computer: at the desktop size when it has a design, else at the design's own.
  const mouse: DeviceMode = others.some((it) => it.mode === "desktop") ? "desktop" : sizeOfDesign(w);
  /** The design and the page at its size, each in its own browser. */
  const both = async (html: string, w: number, h: number, modes: readonly DeviceMode[], mode: DeviceMode) => {
    const { address, missing } = await designAddress(boardId, `${job.title} to compare`, html, cwd);
    // Both to their end, also when one fails: the next comparison uses the same two browsers.
    const [one, two] = await Promise.allSettled([lookAt("board-compare-design", address, w, h, [], false, mode === mouse), lookAt("board-compare-code", url, w, h, modes, false, mode === mouse)]);
    if (one.status === "rejected") throw one.reason;
    if (two.status === "rejected") throw two.reason;
    return { design: one.value, code: two.value, missing };
  };
  const { design, code, missing } = await both(html, w, h, sizesToCheck(w).filter((mode) => !others.some((it) => it.mode === mode)), sizeOfDesign(w));
  if (!samePath(url, code.page.url)) return { state: "problem", url, says: `${pathOfPage(url)} sent Lotus to ${pathOfPage(code.page.url)}. It may need a sign-in.` };
  if (isOtherPage(design.page, code.page)) return { state: "problem", url, says: `${pathOfPage(url)} shows none of the words of this design. Is the address right?` };
  const urls = (blobs: Blob[]) => blobs.map((blob) => URL.createObjectURL(blob));
  const side = (it: typeof design): Side => ({ page: it.page, pictures: urls(it.pictures) });
  const more: Array<{ mode: DeviceMode; seen: Awaited<ReturnType<typeof both>> | null }> = [];
  for (const { mode, node: other } of others) {
    const size = nodeRect(other);
    const seen = await both(String(other.data.text ?? ""), Math.round(size.w), Math.round(size.h), [], mode).catch((error: unknown) => {
      console.warn("[board-compare]", `no comparison at ${mode} size`, error);
      return null;
    });
    more.push({ mode, seen: seen && samePath(url, seen.code.page.url) ? seen : null });
  }
  const own = { design, code, missing };
  const at = mouse === sizeOfDesign(w) ? own : more.find((it) => it.mode === mouse)?.seen;
  const over = at?.design.hover && at.code.hover ? { design: at.design.hover, code: at.code.hover } : null;
  // Object URLs only now: nothing above can fail and leave them behind.
  const sizes = [
    ...code.sizes.map(({ mode, page, pictures }): SizeLook => ({ mode, page, pictures: urls(pictures), problems: page ? sizeProblems(page) : [] })),
    ...more.map(({ mode, seen }): SizeLook => (seen
      ? { mode, page: { url, width: seen.code.page.width, height: seen.code.page.height, paper: seen.code.page.paper, misfits: [], places: [] }, pictures: urls(seen.code.pictures), problems: comparePages(seen.design.page, seen.code.page, seen.missing), design: side(seen.design) }
      : { mode, page: null, pictures: [], problems: [] })),
  ];
  const hover = at && over ? { mode: mouse, design: { page: over.design.page, pictures: urls(over.design.pictures) }, code: { page: over.code.page, pictures: urls(over.code.pictures) }, ...compareHover({ rest: at.design.page, hover: over.design.page }, { rest: at.code.page, hover: over.code.page }, at.missing) } : null;
  return { state: "done", url, hover, of: designKey(node, others), differences: comparePages(design.page, code.page, missing), design: side(design), code: side(code), sizes };
}

export const boardCompareStore = {
  get: (jobId: string): Compared | undefined => results.get(jobId),
  /** `others`: the designs for other sizes that are in the project. */
  start(boardId: string, job: BoardJob, node: Node, url: string, cwd: string | null, others: readonly SizePage[] = []): void {
    if (results.get(job.id)?.state === "looking") return;
    const mine: Compared = { state: "looking", url, step: `Opening ${pathOfPage(url)}`, was: doneOf(results.get(job.id)) };
    put(job.id, mine);
    void inTurn(async () => {
      let next: Compared;
      try {
        next = await Promise.race([compare(boardId, job, node, url, cwd, others), wait(ALL_MS * (1 + others.length)).then(() => { throw new Error("It took too long."); })]);
      } catch (error) {
        next = { state: "problem", url, says: `Lotus could not compare it: ${error instanceof Error ? error.message : String(error)}` };
      }
      // Forgotten meanwhile: the agent works on it again.
      if (results.get(job.id) !== mine) {
        if (next.state === "done") picturesOf(next).forEach((picture) => URL.revokeObjectURL(picture));
        return;
      }
      if (next.state === "done") {
        const { w, h } = nodeRect(node);
        const { mode, state } = worstRow(sizeRows(next, { w, h })) ?? (showing?.jobId === job.id ? showing : { mode: sizeOfDesign(w), state: "rest" as const });
        showing = { jobId: job.id, mode, state, pick: null };
      }
      put(job.id, next);
    });
  },
  /** The agent works on one more size. */
  building(jobId: string): void {
    const now = results.get(jobId);
    const was = doneOf(now);
    if (now && was) put(jobId, { state: "building", url: now.url, was });
  },
  isShown: (): boolean => showing !== null,
  forget: (jobId: string): void => { if (results.has(jobId)) put(jobId, null); },
  /** On the page at this size, with one difference in the light. */
  show(jobId: string, mode: DeviceMode, pick: number | null, state: PageState = "rest"): void {
    if (!doneOf(results.get(jobId))) return;
    showing = { jobId, mode, state, pick };
    tell();
  },
  /** A guess goes with "Fix all", or no longer. */
  ask(jobId: string, mode: DeviceMode, index: number): void {
    const done = results.get(jobId);
    if (done?.state !== "done") return;
    const sizes = done.sizes.map((it) => (it.mode === mode ? { ...it, problems: it.problems.map((one, i) => (i === index && one.guess ? { ...one, asked: !one.asked } : one)) } : it));
    results = new Map(results).set(jobId, { ...done, sizes });
    tell();
  },
  pick(pick: number | null): void {
    if (showing) showing = { ...showing, pick };
    tell();
  },
  hide(): void {
    if (!showing) return;
    showing = null;
    tell();
  },
};

const EMPTY: ReadonlyMap<string, Compared> = new Map();
export const useCompared = () => useSyncExternalStore(subscribe, () => results, () => EMPTY);
export const useShownCompare = () => useSyncExternalStore(subscribe, () => showing, () => null);
