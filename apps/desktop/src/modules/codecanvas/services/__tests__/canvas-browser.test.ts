import { beforeEach, describe, expect, it, vi } from "vitest";

const closed = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/tauri/browser-preview", async (original) => ({
  ...(await original<typeof import("@/lib/tauri/browser-preview")>()),
  closeEmbeddedBrowserPreview: async (slot: string) => void closed.push(slot),
}));

import { openAddress, resetPreviewTabsForTest, tabsOf } from "@/modules/browser/store/preview-tabs-store";
import { browserOfNode, endBrowsersOf, openForTerminal } from "../canvas-browser";

const terminal = { id: "t1", type: "terminal", data: {} };
const wired = { id: "b1", type: "browser", data: { parentTerminalId: "t1" } };
const alone = { id: "b2", type: "browser", data: {} };
const wire = { source: "t1", target: "b1" };
const urls = (browser: string) => tabsOf(browser).tabs.map((tab) => tab.url);

beforeEach(() => {
  closed.length = 0;
  resetPreviewTabsForTest();
});

describe("which browser a node shows", () => {
  it("goes by its terminal, so the agent there finds it, else by its own node", () => {
    expect(browserOfNode(wired)).toBe("canvas-t1");
    expect(browserOfNode({ ...wired, data: {} }, [wire])).toBe("canvas-t1");
    expect(browserOfNode(alone)).toBe("canvas-b2");
  });
});

describe("opening an address for a terminal", () => {
  it("adds a browser when there is none, and uses it when there is one", () => {
    const spawn = vi.fn(() => "b1");
    expect(openForTerminal("t1", "localhost:3000", { nodes: [terminal], edges: [] }, spawn)).toBe("b1");
    expect(spawn).toHaveBeenCalledOnce();
    expect(openForTerminal("t1", "http://localhost:3000/next", { nodes: [terminal, wired], edges: [wire] }, spawn)).toBe("b1");
    expect(spawn).toHaveBeenCalledOnce();
    expect(urls("canvas-t1")).toEqual(["http://localhost:3000/next"]);
  });

  it("does nothing for a terminal of another board", () => {
    const spawn = vi.fn(() => "b1");
    expect(openForTerminal("elsewhere", "localhost:3000", { nodes: [terminal], edges: [] }, spawn)).toBeNull();
    expect(spawn).not.toHaveBeenCalled();
  });
});

it("ends the pages of the nodes that are gone, and no others", () => {
  openAddress("canvas-t1", "http://localhost:3000/");
  openAddress("canvas-b2", "http://localhost:4000/");
  endBrowsersOf([wired, terminal], [wire]);
  expect(urls("canvas-t1")).toEqual([null]);
  expect(urls("canvas-b2")).toEqual(["http://localhost:4000/"]);
});
