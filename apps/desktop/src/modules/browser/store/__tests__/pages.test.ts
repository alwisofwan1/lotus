import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ on: new Map<string, (event: unknown) => void>(), closed: [] as string[], held: [] as string[], pages: [] as unknown[] }));
vi.mock("@/lib/tauri/browser-preview", () => {
  const listen = (name: string) => async (fn: (event: unknown) => void) => void h.on.set(name, fn);
  return {
    ...Object.fromEntries(["PreviewLoad", "PreviewTitle", "Download", "Dialog", "AgentPage"].concat("PageClosed", "PageMade").map((name) => [`listenBrowser${name}`, listen(name)])),
    browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
    openBrowserDialogs: async () => [],
    listBrowserPages: async () => h.pages,
    holdBrowserPage: async (slot: string, on: boolean) => void h.held.push(`${slot} ${on}`),
    closeEmbeddedBrowserPreview: async (slot: string) => void h.closed.push(slot),
  };
});

import { chatOfSlot } from "../../domain/page-id";
import { askPage, closePage, isLivePage, markPageShown, onPageMoved, pageOf, pageOpened, pagesFound, placeOf, prunePages, resetPagesForTest } from "../pages";

const A = "http://localhost:3000/";
const moved = vi.fn();
const open = (slot: string, url = A) => {
  askPage(slot, url);
  pageOpened(slot, url);
};
const load = (slot: string, phase: string, url: string) => h.on.get("PreviewLoad")?.({ label: `main--${slot}`, phase, url });

beforeEach(() => {
  resetPagesForTest();
  h.closed.length = h.held.length = h.pages.length = 0;
  moved.mockClear();
  onPageMoved(moved);
});

describe("a page closed to save memory", () => {
  it("tells its place where it was, and forgets the question it can no longer answer", () => {
    open("p");
    load("p", "finished", `${A}deep`);
    h.on.get("Dialog")?.({ label: "main--p", id: "q", phase: "open", kind: "confirm", message: "Leave?", value: null, origin: "", agent: null });
    expect(pageOf("p").dialog?.id).toBe("q");
    h.on.get("PageClosed")?.({ label: "main--p", url: `${A}deep` });
    // Rust closed it; the UI does not ask for that again.
    expect(h.closed).toEqual([]);
    expect(moved).toHaveBeenCalledWith("p", `${A}deep`, "closed");
    expect(pageOf("p")).toMatchObject({ opened: null, dialog: null, home: A });
    expect(isLivePage("p")).toBe(false);
  });
});

describe("what is known of a page", () => {
  it("goes when its place asks for another address, and its home stays", () => {
    open("p");
    load("p", "finished", `${A}deep`);
    askPage("p", "https://example.com/");
    expect(placeOf(pageOf("p"))).toBeNull();
    expect(pageOf("p").home).toBe(A);
  });

  it("goes for good with its tab, its pane or its chat", () => {
    open("tab");
    open("chat");
    void closePage("tab");
    prunePages((slot) => slot !== "chat");
    expect(h.closed).toEqual(["tab", "chat"]);
    expect([pageOf("tab").home, pageOf("chat").home]).toEqual([null, null]);
  });
});

it("says once that a page is on screen, however many places show it", () => {
  markPageShown("p", true);
  markPageShown("p", true);
  markPageShown("p", false);
  expect(h.held).toEqual(["p true"]);
  markPageShown("p", false);
  expect(h.held).toEqual(["p true", "p false"]);
});

describe("after a reload of the UI", () => {
  const record = { page: { place: "chat", id: "c9", agent: true }, file: null, shown: 1 };

  it("takes its pages back where they were, open or closed to save memory", async () => {
    h.pages.push({ ...record, slot: "odd-name", asked: A, here: `${A}deep`, title: "Deep", open: true }, { ...record, slot: "slept", asked: `${A}old`, here: null, title: "Old", open: false });
    await pagesFound();
    expect(pageOf("odd-name")).toMatchObject({ asked: A, opened: A, here: `${A}deep`, title: "Deep", home: A });
    expect(pageOf("slept")).toMatchObject({ asked: null, opened: null, title: "Old", home: `${A}old` });
    expect(chatOfSlot("odd-name")).toBe("c9");
  });

  it("does not touch a page that opened meanwhile", async () => {
    h.pages.push({ ...record, slot: "p", asked: `${A}old`, here: null, title: null, open: true });
    const found = pagesFound();
    open("p");
    await found;
    expect(pageOf("p").opened).toBe(A);
  });
});
