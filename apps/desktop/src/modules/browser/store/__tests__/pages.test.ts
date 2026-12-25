import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ on: new Map<string, (event: unknown) => void>(), closed: [] as string[] }));
vi.mock("@/lib/tauri/browser-preview", () => {
  const listen = (name: string) => async (fn: (event: unknown) => void) => void h.on.set(name, fn);
  return {
    ...Object.fromEntries(["PreviewLoad", "PreviewTitle", "Download", "Dialog", "AgentPage"].map((name) => [`listenBrowser${name}`, listen(name)])),
    browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
    openBrowserDialogs: async () => [],
    closeEmbeddedBrowserPreview: async (slot: string) => void h.closed.push(slot),
  };
});

import { askPage, closePage, isLivePage, keepPage, onPageMoved, pageOf, pageOpened, placeOf, prunePages, resetPagesForTest } from "../pages";

const A = "http://localhost:3000/";
const moved = vi.fn();
const open = (slot: string, url = A) => {
  askPage(slot, url);
  keepPage(slot);
  pageOpened(slot, url);
};
const load = (slot: string, phase: string, url: string) => h.on.get("PreviewLoad")?.({ label: `main--${slot}`, phase, url });

beforeEach(() => {
  resetPagesForTest();
  h.closed.length = 0;
  moved.mockClear();
  onPageMoved(moved);
});

describe("a page closed to save memory", () => {
  it("tells its place where it was, and forgets the question it can no longer answer", () => {
    open("p");
    load("p", "finished", `${A}deep`);
    h.on.get("Dialog")?.({ label: "main--p", id: "q", phase: "open", kind: "confirm", message: "Leave?", value: null, origin: "", agent: null });
    expect(pageOf("p").dialog?.id).toBe("q");
    ["a", "b", "c", "d", "e"].forEach((slot) => open(slot));
    expect(h.closed).toEqual(["p"]);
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
