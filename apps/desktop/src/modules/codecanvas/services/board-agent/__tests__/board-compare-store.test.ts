import type { Node } from "@xyflow/react";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardJob } from "../board-build";
import { boardCompareStore, designKey, useShownCompare } from "../board-compare-store";

const native = vi.hoisted(() => ({
  browserPreviewReachable: vi.fn(),
  openEmbeddedBrowserPreview: vi.fn(),
  closeEmbeddedBrowserPreview: vi.fn(async () => {}),
  holdBrowserPage: vi.fn(async () => {}),
  readPageProof: vi.fn(),
}));
const ears = vi.hoisted(() => new Map<string, (event: { phase: string }) => void>());
const started = vi.hoisted(() => ({ pagesFound: vi.fn(async () => []) }));
vi.mock("@/lib/tauri/browser-preview", async (load) => ({ ...(await load<object>()), ...native }));
vi.mock("@/modules/browser/store/pages", () => started);
vi.mock("@/modules/browser/native/page-events", () => ({
  onPageEvent: (_: string, slot: string, hear: (event: { phase: string }) => void) => {
    ears.set(slot, hear);
    return { off: () => ears.delete(slot), ready: Promise.resolve() };
  },
}));
vi.mock("../board-agent-chat", () => ({ boardThread: async () => "t-1", savePage: async () => "/tmp/my designs/login.html" }));
vi.mock("../board-page-fonts", () => ({ fontsOfPage: async () => ({ css: "", missing: [] }) }));

const url = "http://localhost:5173/login";
const node: Node = { id: "p", type: "shape", position: { x: 0, y: 0 }, width: 340, height: 520, data: { shape: "page", text: "<h1>Sign in</h1>" } };
let turn = 0;
const newJob = (): BoardJob => ({ id: `job-${++turn}`, title: "Login form", w: 340, h: 520, agentId: "kai", agentName: "Kai", ask: "", at: 1, doneAt: 2, pageId: "p", url });

const looks = { size: 20, weight: "600", colour: "#1d1418", font: "Inter", spacing: 0, line: "", slant: "" };
function bytes(size: number, at: string, picture: boolean): ArrayBuffer {
  return packed({ url: at, width: 340, view: 520, height: 520, zoom: 1, paper: "#ffffff", busy: false, parts: [{ k: "text", t: "h1", x: "Sign in", b: [28, 42, 65, 24], l: { ...looks, size } }] }, picture);
}
function packed(page: object, picture: boolean): ArrayBuffer {
  const parts = [new TextEncoder().encode(JSON.stringify(page)), ...(picture ? [new Uint8Array([1, 2, 3])] : [])];
  const all = new Uint8Array(parts.reduce((sum, part) => sum + 4 + part.length, 0));
  let from = 0;
  for (const part of parts) {
    new DataView(all.buffer).setUint32(from, part.length, true);
    all.set(part, from + 4);
    from += 4 + part.length;
  }
  return all.buffer;
}
const ended = async (id: string) => {
  await waitFor(() => expect(boardCompareStore.get(id)?.state).not.toBe("looking"), { timeout: 4000 });
  return boardCompareStore.get(id);
};

let code = { size: 21, at: url };
beforeEach(() => {
  vi.clearAllMocks();
  code = { size: 21, at: url };
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  native.browserPreviewReachable.mockResolvedValue("ok");
  native.openEmbeddedBrowserPreview.mockImplementation(async (_url: string, _bounds: object, slot: string) => { ears.get(slot)?.({ phase: "finished" }); });
  native.readPageProof.mockImplementation(async (slot: string, _marks: unknown, picture: boolean, size: { width: number; check?: boolean }) => (size.check ? packed({ url: code.at, width: size.width, height: 900, paper: "", faults: [], places: [], stretched: size.width > 1000 ? [{ tag: "button", selector: ".go", width: 1384, boxes: [[28, 302, 1384, 48]] }] : [] }, picture) : slot.endsWith("design") ? bytes(20, "http://127.0.0.1:1/x.html", picture) : bytes(code.size, code.at, picture)));
});

describe("comparing a page with its design", () => {
  it("measures both out of sight, shows the result and closes both", async () => {
    const job = newJob();
    boardCompareStore.start("board", job, node, url, null);
    expect(boardCompareStore.get(job.id)).toMatchObject({ state: "looking", step: "Opening /login" });
    expect(await ended(job.id)).toMatchObject({ state: "done", of: designKey(node), differences: [{ what: "Title text size", says: "is 21, should be 20" }] });
    expect(native.openEmbeddedBrowserPreview.mock.calls.map(([at, bounds]) => [at, bounds.x])).toEqual([["file:///tmp/my%20designs/login.html", -100_000], [url, -100_000]]);
    expect(native.closeEmbeddedBrowserPreview).toHaveBeenCalledTimes(2);
    expect(renderHook(() => useShownCompare()).result.current).toEqual({ jobId: job.id, mode: "mobile", state: "rest", pick: null });

    // Again: the answer stays on screen until the new one is there.
    boardCompareStore.start("board", job, node, url, null);
    expect(renderHook(() => useShownCompare()).result.current?.jobId).toBe(job.id);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    code.size = 20;
    expect(await ended(job.id)).toMatchObject({ state: "done", differences: [] });
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(6);
    expect(renderHook(() => useShownCompare()).result.current).toMatchObject({ mode: "desktop" });

    boardCompareStore.forget(job.id);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(12);
    expect(renderHook(() => useShownCompare()).result.current).toBeNull();
  });

  it("looks at the other sizes, and goes on when one cannot be read", async () => {
    const read = native.readPageProof.getMockImplementation()!;
    native.readPageProof.mockImplementation(async (...all: unknown[]) => {
      if ((all[3] as { width: number }).width === 820) throw "This page is too long to compare.";
      return read(...all);
    });
    const job = newJob();
    boardCompareStore.start("board", job, node, url, null);
    const guess = { what: "Button", says: "is 1384 px wide", guess: true, where: ".go" };
    expect(await ended(job.id)).toMatchObject({ state: "done", sizes: [{ mode: "tablet", page: null }, { mode: "desktop", problems: [guess] }] });
    boardCompareStore.ask(job.id, "desktop", 0);
    expect(boardCompareStore.get(job.id)).toMatchObject({ sizes: [{}, { problems: [{ asked: true }] }] });
  });

  it("looks once with the mouse on the page, and shows what it does not change", async () => {
    code.size = 20;
    const read = native.readPageProof.getMockImplementation()!;
    native.readPageProof.mockImplementation(async (slot: string, marks: unknown, picture: boolean, size: { width: number; hover?: boolean }) => (size.hover && slot.endsWith("design") ? bytes(24, "http://127.0.0.1:1/x.html", picture) : read(slot, marks, picture, size)));
    const job = newJob();
    boardCompareStore.start("board", job, node, url, null);
    expect(await ended(job.id)).toMatchObject({ state: "done", differences: [], hover: { mode: "mobile", problems: [{ what: "Title text size", says: "is 20, should be 24" }] } });
    expect(native.readPageProof.mock.calls.filter((call) => (call[3] as { hover?: boolean }).hover)).toHaveLength(2);
    expect(renderHook(() => useShownCompare()).result.current).toMatchObject({ mode: "mobile", state: "hover" });
  });

  it("goes on without the mouse when that cannot be read", async () => {
    const read = native.readPageProof.getMockImplementation()!;
    native.readPageProof.mockImplementation(async (...all: unknown[]) => {
      if ((all[3] as { hover?: boolean }).hover) throw "The page took too long to answer.";
      return read(...all);
    });
    const job = newJob();
    boardCompareStore.start("board", job, node, url, null);
    expect(await ended(job.id)).toMatchObject({ state: "done", hover: null, differences: [{}] });
  });

  it("compares another size with its own design, and stays there while the agent adds it", async () => {
    const job = newJob();
    const tablet = { mode: "tablet" as const, node: { ...node, id: "t", width: 820, height: 1180 }, sent: true };
    boardCompareStore.start("board", job, node, url, null);
    await ended(job.id);
    boardCompareStore.show(job.id, "tablet", null);
    boardCompareStore.building(job.id);
    expect(boardCompareStore.get(job.id)?.state).toBe("building");
    expect(renderHook(() => useShownCompare()).result.current?.mode).toBe("tablet");
    code.size = 20;
    const read = native.readPageProof.getMockImplementation()!;
    native.readPageProof.mockImplementation(async (slot: string, marks: unknown, picture: boolean, size: { width: number }) => (size.width === 1440 ? packed({ url, width: 1440, height: 900, paper: "", faults: [], places: [] }, picture) : read(slot, marks, picture, size)));
    boardCompareStore.start("board", job, node, url, null, [tablet]);
    const now = await ended(job.id);
    expect(now).toMatchObject({ state: "done", of: designKey(node, [tablet]), differences: [] });
    expect(now?.state === "done" && now.sizes.map((it) => [it.mode, Boolean(it.design), it.problems.length])).toEqual([["desktop", false, 0], ["tablet", true, 0]]);
    expect(renderHook(() => useShownCompare()).result.current?.mode).toBe("tablet");
  });

  // Lotus closes browsers without a place while its UI starts: one opened before that was gone at once.
  it("opens nothing before Lotus knows its own browsers", async () => {
    let known = () => {};
    const start = new Promise<never[]>((resolve) => { known = () => resolve([]); });
    started.pagesFound.mockImplementation(() => start);
    const job = newJob();
    boardCompareStore.start("board", job, node, url, null);
    await waitFor(() => expect(started.pagesFound).toHaveBeenCalled());
    expect(native.openEmbeddedBrowserPreview).not.toHaveBeenCalled();
    started.pagesFound.mockImplementation(async () => []);
    known();
    expect((await ended(job.id))?.state).toBe("done");
  });

  it("waits when nothing answers, and opens no browser", async () => {
    native.browserPreviewReachable.mockResolvedValue("refused");
    const job = newJob();
    boardCompareStore.start("board", job, node, url, null);
    expect(await ended(job.id)).toEqual({ state: "off", url });
    expect(native.openEmbeddedBrowserPreview).not.toHaveBeenCalled();
  });

  it("says where the app sent it", async () => {
    code.at = "http://localhost:5173/sign-in";
    const job = newJob();
    boardCompareStore.start("board", job, node, url, null);
    expect(await ended(job.id)).toMatchObject({ state: "problem", says: "/login sent Lotus to /sign-in. It may need a sign-in." });
  });

  it("closes both before the next one starts, also when one of them fails", async () => {
    const read = native.readPageProof.getMockImplementation()!;
    native.readPageProof.mockImplementation(async (slot: string, ...rest: unknown[]) => {
      if (slot.endsWith("design")) throw "The preview browser is not open.";
      return read(slot, ...rest);
    });
    const [bad, good] = [newJob(), newJob()];
    boardCompareStore.start("board", bad, node, url, null);
    expect(await ended(bad.id)).toMatchObject({ state: "problem", says: "Lotus could not compare it: The preview browser is not open." });
    expect(native.closeEmbeddedBrowserPreview).toHaveBeenCalledTimes(2);
    native.browserPreviewReachable.mockResolvedValue("refused");
    boardCompareStore.start("board", good, node, url, null);
    expect((await ended(good.id))?.state).toBe("off");
  });
});
