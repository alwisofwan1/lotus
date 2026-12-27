"use client";
import { useSyncExternalStore } from "react";
import type { Node } from "@xyflow/react";
import { browserPreviewReachable, closeEmbeddedBrowserPreview, holdBrowserPage, openEmbeddedBrowserPreview, readPageProof } from "@/lib/tauri/browser-preview";
import { onPageEvent } from "@/modules/browser/native/page-events";
import { pagesFound } from "@/modules/browser/store/pages";
import { boardThread, savePage } from "./board-agent-chat";
import { boardAgentStore } from "./board-agent-store";
import type { BoardJob } from "./board-build";
import { comparePages, isOtherPage, pathOfPage, readSeen, type Difference, type SeenPage } from "./board-compare";
import { pageDocument } from "./board-page-dom";
import { fontsOfPage } from "./board-page-fonts";
import { nodeRect } from "./board-shapes";

/** One side: what was measured, and its picture as object URLs from the top down. */
export interface Side {
  page: SeenPage;
  pictures: string[];
}
export type Compared =
  /** `was`: the answer before this one, which stays on screen until then. */
  | { state: "looking"; url: string; step: string; was?: Done }
  /** Nothing listens at the address yet. */
  | { state: "off"; url: string }
  | { state: "problem"; url: string; says: string }
  | Done;
interface Done { state: "done"; url: string; of: string; differences: Difference[]; design: Side; code: Side }
export type CompareLook = "slide" | "differences";

/** What was compared: another design since then makes the answer old. */
export const designKey = (node: Node): string => {
  const { w, h } = nodeRect(node);
  return JSON.stringify([Math.round(w), Math.round(h), node.data.text]);
};

let results: ReadonlyMap<string, Compared> = new Map();
/** `pick`: the difference the user looks at. */
let showing: { jobId: string; look: CompareLook; pick: number | null } | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
/** The answer one can see: also while Lotus compares again. */
export const doneOf = (it: Compared | null | undefined): Done | undefined => (it?.state === "done" ? it : it?.state === "looking" ? it.was : undefined);
function put(jobId: string, next: Compared | null) {
  const was = doneOf(results.get(jobId));
  if (was && was !== doneOf(next)) for (const side of [was.design, was.code]) side.pictures.forEach((url) => URL.revokeObjectURL(url));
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

/** Opens `url` in a browser nobody sees, waits until it rests, and measures it. */
async function lookAt(slot: string, url: string, w: number, h: number): Promise<{ page: SeenPage; pictures: Blob[] }> {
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
    return seen;
  } finally {
    ear.off();
    await holdBrowserPage(slot, false).catch(() => undefined);
    await closeEmbeddedBrowserPreview(slot).catch((error: unknown) => console.warn("[board-compare] the browser did not close", error));
  }
}

const fileAddress = (path: string) => `file://${path.split("/").map(encodeURIComponent).join("/")}`;
const samePath = (a: string, b: string) => pathOfPage(a).replace(/\/$/, "") === pathOfPage(b).replace(/\/$/, "");

async function compare(boardId: string, job: BoardJob, node: Node, url: string, cwd: string | null): Promise<Compared> {
  if ((await browserPreviewReachable(url)) !== "ok") return { state: "off", url };
  const html = String(node.data.text ?? "");
  const rect = nodeRect(node);
  const [w, h] = [Math.round(rect.w), Math.round(rect.h)];
  const { threads, runner } = boardAgentStore.get(boardId);
  const thread = threads[runner] ?? threads.claude ?? threads.codex ?? (await boardThread(boardId, runner, cwd));
  const fonts = await fontsOfPage(html);
  const file = await savePage(thread, `${job.title} to compare`, pageDocument(html, fonts.css));
  // Both to their end, also when one fails: the next comparison uses the same two browsers.
  const [one, two] = await Promise.allSettled([lookAt("board-compare-design", fileAddress(file), w, h), lookAt("board-compare-code", url, w, h)]);
  if (one.status === "rejected") throw one.reason;
  if (two.status === "rejected") throw two.reason;
  const [design, code] = [one.value, two.value];
  if (!samePath(url, code.page.url)) return { state: "problem", url, says: `${pathOfPage(url)} sent Lotus to ${pathOfPage(code.page.url)}. It may need a sign-in.` };
  if (isOtherPage(design.page, code.page)) return { state: "problem", url, says: `${pathOfPage(url)} shows none of the words of this design. Is the address right?` };
  const side = (it: typeof design): Side => ({ page: it.page, pictures: it.pictures.map((blob) => URL.createObjectURL(blob)) });
  return { state: "done", url, of: designKey(node), differences: comparePages(design.page, code.page, fonts.missing), design: side(design), code: side(code) };
}

/** One at a time: both use the same two browsers. */
let turn: Promise<void> = Promise.resolve();

export const boardCompareStore = {
  get: (jobId: string): Compared | undefined => results.get(jobId),
  start(boardId: string, job: BoardJob, node: Node, url: string, cwd: string | null): void {
    if (results.get(job.id)?.state === "looking") return;
    const mine: Compared = { state: "looking", url, step: `Opening ${pathOfPage(url)}`, was: doneOf(results.get(job.id)) };
    put(job.id, mine);
    turn = turn.then(async () => {
      let next: Compared;
      try {
        next = await Promise.race([compare(boardId, job, node, url, cwd), wait(ALL_MS).then(() => { throw new Error("It took too long."); })]);
      } catch (error) {
        next = { state: "problem", url, says: `Lotus could not compare it: ${error instanceof Error ? error.message : String(error)}` };
      }
      // Forgotten meanwhile: the agent works on it again.
      if (results.get(job.id) !== mine) {
        if (next.state === "done") for (const it of [next.design, next.code]) it.pictures.forEach((picture) => URL.revokeObjectURL(picture));
        return;
      }
      if (next.state === "done") showing = { jobId: job.id, look: next.differences.length > 0 ? "differences" : "slide", pick: null };
      put(job.id, next);
    });
  },
  forget: (jobId: string): void => { if (results.has(jobId)) put(jobId, null); },
  /** On the page, with one difference in the light. */
  show(jobId: string, pick: number): void {
    showing = { jobId, look: "differences", pick };
    tell();
  },
  look(look: CompareLook): void {
    if (showing) showing = { ...showing, look, pick: null };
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
