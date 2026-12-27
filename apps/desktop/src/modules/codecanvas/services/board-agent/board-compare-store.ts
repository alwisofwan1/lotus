"use client";
import { useSyncExternalStore } from "react";
import type { Node } from "@xyflow/react";
import { browserPreviewReachable, closeEmbeddedBrowserPreview, holdBrowserPage, openEmbeddedBrowserPreview, readPageProof } from "@/lib/tauri/browser-preview";
import { VIEWPORT_PRESETS, type DeviceMode } from "@/lib/browser-viewport";
import { readSizedPage, tookSize } from "@/modules/browser/domain/page-sizes";
import { onPageEvent } from "@/modules/browser/native/page-events";
import { pagesFound } from "@/modules/browser/store/pages";
import { boardThread, savePage } from "./board-agent-chat";
import { boardAgentStore } from "./board-agent-store";
import type { BoardJob } from "./board-build";
import { comparePages, isOtherPage, pathOfPage, readSeen, type Difference, type SeenPage } from "./board-compare";
import { sizeOfDesign, sizeProblems, sizeRows, sizesToCheck, worstSize, type SizeLook } from "./board-compare-sizes";
import { pageDocument } from "./board-page-dom";
import { fontsOfPage } from "./board-page-fonts";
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
interface Done { state: "done"; url: string; of: string; differences: Difference[]; design: Side; code: Side; sizes: SizeLook[] }

/** What was compared: another design since then makes the answer old. */
export const designKey = (node: Node, others: readonly SizePage[] = []): string => JSON.stringify([node, ...others.map((it) => it.node)].map((it) => {
  const { w, h } = nodeRect(it);
  return [Math.round(w), Math.round(h), it.data.text];
}));

let results: ReadonlyMap<string, Compared> = new Map();
/** `pick`: the difference the user looks at, of those at this size. */
let showing: { jobId: string; mode: DeviceMode; pick: number | null } | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** The answer one can see: also while Lotus compares again. */
export const doneOf = (it: Compared | null | undefined): Done | undefined => (it?.state === "done" ? it : it?.state === "looking" || it?.state === "building" ? it.was : undefined);
const picturesOf = (it: Done) => [it.design, it.code, ...it.sizes, ...it.sizes.flatMap((size) => size.design ?? [])].flatMap((side) => side.pictures);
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

const LOAD_MS = 20_000;
/** Whatever hangs, the next comparison gets its turn. */
const ALL_MS = 60_000;
const LOOK_MS = 350;
/** A page that never rests (a clock, an animation) is taken as it is after this many looks. */
const LOOKS = 14;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type SizeSeen = Pick<SizeLook, "mode" | "page"> & { pictures: Blob[] };
/** The same page at another size. One that cannot be read (too long, moved away) does not stop the rest. */
async function lookAtSize(slot: string, mode: DeviceMode, url: string): Promise<SizeSeen> {
  try {
    const { width, height } = VIEWPORT_PRESETS[mode];
    const seen = readSizedPage(await readPageProof(slot, [], true, { width, height, zoom: 1, check: true }));
    if (seen && seen.pictures.length > 0 && tookSize(seen.page, mode) && samePath(url, seen.page.url)) return { mode, ...seen };
    console.warn("[board-compare]", `no reading at ${mode} size`);
  } catch (error) {
    console.warn("[board-compare]", `no reading at ${mode} size`, error);
  }
  return { mode, page: null, pictures: [] };
}

/** Opens `url` in a browser nobody sees, waits until it rests, and measures it; then again at each of `modes`. */
async function lookAt(slot: string, url: string, w: number, h: number, modes: readonly DeviceMode[] = []): Promise<{ page: SeenPage; pictures: Blob[]; sizes: SizeSeen[] }> {
  let loaded = () => {};
  const load = new Promise<boolean>((resolve) => { loaded = () => resolve(true); });
  const ear = onPageEvent("load", slot, (event) => { if (event.phase === "finished") loaded(); });
  try {
    await ear.ready;
    // While the UI starts, Lotus closes the browsers it finds without a place. This one must come after that look.
    await pagesFound();
    await openEmbeddedBrowserPreview(url, { x: -100_000, y: 0, width: w, height: h }, slot);
    await holdBrowserPage(slot, true);
    if (!(await Promise.race([load, wait(LOAD_MS).then(() => false)]))) throw new Error("The page did not finish loading.");
    const size = { width: w, height: h, zoom: 1, parts: true };
    let last = "";
    for (let i = 0; i < LOOKS; i++) {
      const seen = readSeen(await readPageProof(slot, [], false, size));
      const now = seen && !seen.page.busy && seen.page.parts.length > 0 ? JSON.stringify(seen.page) : "";
      if (now && now === last) break;
      last = now;
      await wait(LOOK_MS);
    }
    const seen = readSeen(await readPageProof(slot, [], true, size));
    if (!seen || seen.pictures.length === 0) throw new Error("The page could not be read.");
    const sizes: SizeSeen[] = [];
    for (const mode of modes) sizes.push(await lookAtSize(slot, mode, seen.page.url));
    return { ...seen, sizes };
  } finally {
    ear.off();
    await holdBrowserPage(slot, false).catch(() => undefined);
    await closeEmbeddedBrowserPreview(slot).catch((error: unknown) => console.warn("[board-compare] the browser did not close", error));
  }
}

const fileAddress = (path: string) => `file://${path.split("/").map(encodeURIComponent).join("/")}`;
const samePath = (a: string, b: string) => pathOfPage(a).replace(/\/$/, "") === pathOfPage(b).replace(/\/$/, "");

async function compare(boardId: string, job: BoardJob, node: Node, url: string, cwd: string | null, others: readonly SizePage[]): Promise<Compared> {
  if ((await browserPreviewReachable(url)) !== "ok") return { state: "off", url };
  const html = String(node.data.text ?? "");
  const rect = nodeRect(node);
  const [w, h] = [Math.round(rect.w), Math.round(rect.h)];
  const { threads, runner } = boardAgentStore.get(boardId);
  const thread = threads[runner] ?? threads.claude ?? threads.codex ?? (await boardThread(boardId, runner, cwd));
  /** The design and the page at its size, each in its own browser. */
  const both = async (html: string, w: number, h: number, modes: readonly DeviceMode[]) => {
    const fonts = await fontsOfPage(html);
    const file = await savePage(thread, `${job.title} to compare`, pageDocument(html, fonts.css));
    // Both to their end, also when one fails: the next comparison uses the same two browsers.
    const [one, two] = await Promise.allSettled([lookAt("board-compare-design", fileAddress(file), w, h), lookAt("board-compare-code", url, w, h, modes)]);
    if (one.status === "rejected") throw one.reason;
    if (two.status === "rejected") throw two.reason;
    return { design: one.value, code: two.value, missing: fonts.missing };
  };
  const { design, code, missing } = await both(html, w, h, sizesToCheck(w).filter((mode) => !others.some((it) => it.mode === mode)));
  if (!samePath(url, code.page.url)) return { state: "problem", url, says: `${pathOfPage(url)} sent Lotus to ${pathOfPage(code.page.url)}. It may need a sign-in.` };
  if (isOtherPage(design.page, code.page)) return { state: "problem", url, says: `${pathOfPage(url)} shows none of the words of this design. Is the address right?` };
  const urls = (blobs: Blob[]) => blobs.map((blob) => URL.createObjectURL(blob));
  const side = (it: typeof design): Side => ({ page: it.page, pictures: urls(it.pictures) });
  const more: Array<{ mode: DeviceMode; seen: Awaited<ReturnType<typeof both>> | null }> = [];
  for (const { mode, node: other } of others) {
    const size = nodeRect(other);
    const seen = await both(String(other.data.text ?? ""), Math.round(size.w), Math.round(size.h), []).catch((error: unknown) => {
      console.warn("[board-compare]", `no comparison at ${mode} size`, error);
      return null;
    });
    more.push({ mode, seen: seen && samePath(url, seen.code.page.url) ? seen : null });
  }
  // Object URLs only now: nothing above can fail and leave them behind.
  const sizes = [
    ...code.sizes.map(({ mode, page, pictures }): SizeLook => ({ mode, page, pictures: urls(pictures), problems: page ? sizeProblems(page) : [] })),
    ...more.map(({ mode, seen }): SizeLook => (seen
      ? { mode, page: { url, width: seen.code.page.width, height: seen.code.page.height, paper: seen.code.page.paper, misfits: [], places: [] }, pictures: urls(seen.code.pictures), problems: comparePages(seen.design.page, seen.code.page, seen.missing), design: side(seen.design) }
      : { mode, page: null, pictures: [], problems: [] })),
  ];
  return { state: "done", url, of: designKey(node, others), differences: comparePages(design.page, code.page, missing), design: side(design), code: side(code), sizes };
}

/** One at a time: both use the same two browsers. */
let turn: Promise<void> = Promise.resolve();

export const boardCompareStore = {
  get: (jobId: string): Compared | undefined => results.get(jobId),
  /** `others`: the designs for other sizes that are in the project. */
  start(boardId: string, job: BoardJob, node: Node, url: string, cwd: string | null, others: readonly SizePage[] = []): void {
    if (results.get(job.id)?.state === "looking") return;
    const mine: Compared = { state: "looking", url, step: `Opening ${pathOfPage(url)}`, was: doneOf(results.get(job.id)) };
    put(job.id, mine);
    turn = turn.then(async () => {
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
        showing = { jobId: job.id, mode: worstSize(sizeRows(next, { w, h })) ?? (showing?.jobId === job.id ? showing.mode : sizeOfDesign(w)), pick: null };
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
  show(jobId: string, mode: DeviceMode, pick: number | null): void {
    if (!doneOf(results.get(jobId))) return;
    showing = { jobId, mode, pick };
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
