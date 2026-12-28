import { closeEmbeddedBrowserPreview, holdBrowserPage, openEmbeddedBrowserPreview, readPageProof } from "@/lib/tauri/browser-preview";
import { VIEWPORT_PRESETS, type DeviceMode } from "@/lib/browser-viewport";
import { readSizedPage, tookSize } from "@/modules/browser/domain/page-sizes";
import { onPageEvent } from "@/modules/browser/native/page-events";
import { pagesFound } from "@/modules/browser/store/pages";
import { boardThread, savePage } from "./board-agent-chat";
import { boardAgentStore } from "./board-agent-store";
import { pathOfPage, readSeen, type SeenPage } from "./board-compare";
import type { SizeLook } from "./board-compare-sizes";
import { pageDocument } from "./board-page-dom";
import { fontsOfPage } from "./board-page-fonts";

// A page in a browser nobody sees: measured, and as a picture. For Compare, and for a picture of the Board.

const LOAD_MS = 20_000;
const LOOK_MS = 350;
/** A page that never rests (a clock, an animation) is taken as it is after this many looks. */
const LOOKS = 14;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Seen = NonNullable<ReturnType<typeof readSeen>>;
export type SizeSeen = Pick<SizeLook, "mode" | "page"> & { pictures: Blob[] };
/** The same page at another size. One that cannot be read (too long, moved away) does not stop the rest. */
async function lookAtSize(slot: string, mode: DeviceMode, url: string): Promise<SizeSeen> {
  try {
    const { width, height } = VIEWPORT_PRESETS[mode];
    const seen = readSizedPage(await readPageProof(slot, [], true, { width, height, zoom: 1, check: true }));
    if (seen && seen.pictures.length > 0 && tookSize(seen.page, mode) && samePlace(url, seen.page.url)) return { mode, ...seen };
    console.warn("[board-compare]", `no reading at ${mode} size`);
  } catch (error) {
    console.warn("[board-compare]", `no reading at ${mode} size`, error);
  }
  return { mode, page: null, pictures: [] };
}

/** `hover`: also as if the mouse is on every part. `clear`: its pictures have nothing under the page. Opens `url` in a browser nobody sees, waits until it rests, and measures it; then again at each of `modes`. */
export async function lookAt(slot: string, url: string, w: number, h: number, modes: readonly DeviceMode[] = [], clear = false, hover = false): Promise<{ page: SeenPage; pictures: Blob[]; hover: Seen | null; sizes: SizeSeen[] }> {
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
    const seen = readSeen(await readPageProof(slot, [], true, clear ? { ...size, clear } : size));
    if (!seen || seen.pictures.length === 0) throw new Error("The page could not be read.");
    const over = hover ? await readPageProof(slot, [], true, { ...size, hover: true }).then(readSeen).catch((error: unknown) => {
      console.warn("[board-compare]", "no reading with the mouse on it", error);
      return null;
    }) : null;
    const sizes: SizeSeen[] = [];
    for (const mode of modes) sizes.push(await lookAtSize(slot, mode, seen.page.url));
    return { ...seen, hover: over && over.pictures.length > 0 ? over : null, sizes };
  } finally {
    ear.off();
    await holdBrowserPage(slot, false).catch(() => undefined);
    await closeEmbeddedBrowserPreview(slot).catch((error: unknown) => console.warn("[board-compare] the browser did not close", error));
  }
}

const fileAddress = (path: string) => `file://${path.split("/").map(encodeURIComponent).join("/")}`;

const samePlace = (a: string, b: string) => pathOfPage(a).replace(/\/$/, "") === pathOfPage(b).replace(/\/$/, "");

/** A page of the Board as a file that browser can open, with the project's fonts in it. */
export async function designAddress(boardId: string, title: string, html: string, cwd: string | null): Promise<{ address: string; missing: string[] }> {
  const { threads, runner } = boardAgentStore.get(boardId);
  const thread = threads[runner] ?? threads.claude ?? threads.codex ?? (await boardThread(boardId, runner, cwd));
  const fonts = await fontsOfPage(html);
  return { address: fileAddress(await savePage(thread, title, pageDocument(html, fonts.css))), missing: fonts.missing };
}

/** One at a time: all use the same browsers. */
let turn: Promise<unknown> = Promise.resolve();
export function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const mine = turn.then(job);
  turn = mine.catch(() => undefined);
  return mine;
}
