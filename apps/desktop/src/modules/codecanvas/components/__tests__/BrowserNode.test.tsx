import { act, fireEvent, render, screen } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@xyflow/react", async (original) => ({
  ...(await original<typeof import("@xyflow/react")>()),
  Handle: () => null,
  NodeResizer: () => null,
}));
const calls = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/tauri/browser-preview", async (original) => {
  const real = await original<Record<string, unknown>>();
  const quiet = Object.fromEntries(Object.keys(real).map((name) => [name, name.startsWith("listen") ? async () => () => {} : async () => null]));
  return {
    ...quiet,
    browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
    openBrowserDialogs: async () => [],
    listBrowserPages: async () => [],
    browserPreviewReachable: async () => "ok",
    openEmbeddedBrowserPreview: async (url: string, _box: unknown, slot: string) => void calls.push(`open ${slot} ${url}`),
    setEmbeddedBrowserPreviewVisible: async (slot: string, on: boolean) => void calls.push(`${on ? "show" : "hide"} ${slot}`),
  };
});
vi.mock("@/lib/tauri/browser-agent-steps", () => ({ listenAgentSteps: async () => () => {}, readAgentSteps: async () => [], readAgentStepPicture: async () => null }));
vi.mock("@/lib/tauri/canvas-browser", () => ({ focusCanvasMainWebview: vi.fn(async () => {}) }));
vi.mock("@/modules/browser/store/useNoteDictation", () => ({ useNoteDictation: () => () => {} }));
vi.mock("@/lib/tauri-api", () => ({ openExternalLink: vi.fn(), openPathReference: vi.fn() }));
const sendToNode = vi.hoisted(() => vi.fn(async (): Promise<{ ok: boolean; reason?: string }> => ({ ok: true })));
vi.mock("../../services/terminal-message", () => ({ sendToNode }));

import { focusCanvasMainWebview } from "@/lib/tauri/canvas-browser";
import type { Pick } from "@/modules/browser/domain/preview";
import * as notes from "@/modules/browser/store/design-notes-store";
import { pagesFound, resetPagesForTest } from "@/modules/browser/store/pages";
import { newTab, resetPreviewTabsForTest, tabsOf } from "@/modules/browser/store/preview-tabs-store";
import { acquireCanvasOcclusion } from "../../services/canvas-occlusion-store";
import { BrowserNode } from "../nodes/BrowserNode";

const dispatch = vi.fn();
const flush = () => act(async () => {
  for (let i = 0; i < 8; i++) await new Promise((done) => setTimeout(done, 5));
});
const node = (data: Record<string, unknown> = {}, props: Record<string, unknown> = {}) => (
  <ReactFlowProvider>
    <BrowserNode {...({ id: "b1", type: "browser", data: { url: "http://localhost:3000/", parentTerminalId: "t1", dispatchCommand: dispatch, ...data }, ...props } as unknown as NodeProps)} />
  </ReactFlowProvider>
);
let left = 100;
const original = Element.prototype.getBoundingClientRect;

beforeEach(async () => {
  calls.length = 0;
  left = 100;
  dispatch.mockClear();
  sendToNode.mockClear();
  resetPagesForTest();
  resetPreviewTabsForTest();
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const [x, y, width, height] = this.classList.contains("chat-stage-page") ? [left, 100, 500, 400] : [0, 0, 0, 0];
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON() {} } as DOMRect;
  };
  await pagesFound();
});
afterEach(() => {
  Element.prototype.getBoundingClientRect = original;
  vi.restoreAllMocks();
});

describe("a browser on a Canvas", () => {
  it("is the Lotus Browser, by its terminal, with the bar in the node's own row", async () => {
    render(node());
    await flush();
    expect(calls).toContain("open canvas-t1 http://localhost:3000/");
    expect(document.querySelector(".canvas-browser-head")?.contains(screen.getByLabelText("Address"))).toBe(true);
    await act(async () => void newTab("canvas-t1"));
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });

  it("loads nothing while its box is off the board", async () => {
    left = 5000;
    render(node());
    await flush();
    expect(calls.filter((call) => call.startsWith("open"))).toEqual([]);
  });

  it("steps aside while it is dragged or something lies over the board, and gives the keyboard back", async () => {
    const view = render(node());
    await flush();
    view.rerender(node({}, { dragging: true }));
    await flush();
    expect(calls.at(-1)).toBe("hide canvas-t1");
    view.rerender(node());
    await flush();
    expect(calls.at(-1)).toBe("show canvas-t1");
    let release = () => {};
    act(() => void (release = acquireCanvasOcclusion("test")));
    await flush();
    expect(calls.at(-1)).toBe("hide canvas-t1");
    expect(focusCanvasMainWebview).toHaveBeenCalled();
    act(() => release());
  });

  it("keeps its tabs when the board comes back, whatever address the board saved", async () => {
    const view = render(node());
    await flush();
    view.unmount();
    render(node({ url: "http://localhost:9999/" }));
    await flush();
    expect(tabsOf("canvas-t1").tabs.map((tab) => tab.url)).toEqual(["http://localhost:3000/"]);
  });

  it("tells the board where it is, and only once", async () => {
    const patches = () => dispatch.mock.calls.filter(([command]) => command.kind === "patch-browser");
    const view = render(node());
    await flush();
    expect(patches().at(-1)?.[0].patch).toEqual({ url: "http://localhost:3000/", state: "active" });
    // A patch draws the board again, with a new dispatchCommand each time.
    dispatch.mockClear();
    view.rerender(node({ state: "active", dispatchCommand: (command: unknown) => dispatch(command) }));
    await flush();
    expect(patches()).toEqual([]);
  });

  it("closes and maximizes by the node's commands", async () => {
    render(node());
    fireEvent.click(screen.getByRole("button", { name: "Maximize" }));
    fireEvent.click(screen.getByRole("button", { name: "Close browser" }));
    expect(dispatch.mock.calls.map(([command]) => command.kind)).toEqual(expect.arrayContaining(["focus-node", "close-node"]));
  });
});

describe("notes on a Canvas page", () => {
  const pick = { id: "n1", url: "http://localhost:3000/", selector: "h1", tag: "h1", text: "Acme", images: [], attachments: [], box: null, note: { slot: "canvas-t1", owner: "canvas-t1", text: "Make it larger", changes: {}, words: null, els: [{ name: "Heading" }] } } as unknown as Pick;

  it("wait in a row, go to the terminal together, and stay when they did not arrive", async () => {
    vi.spyOn(notes, "useNotesFor").mockReturnValue([pick]);
    vi.spyOn(notes, "notesToSend").mockResolvedValue([pick]);
    const sent = vi.spyOn(notes, "notesSent").mockImplementation(() => {});
    sendToNode.mockResolvedValueOnce({ ok: false, reason: "The terminal is closed." });
    render(node());
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /^Send to/ }));
    await flush();
    expect(sent).not.toHaveBeenCalled();
    expect(document.querySelector(".canvas-browser-notes-says")?.textContent).toBe("The terminal is closed.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await flush();
    expect(sendToNode).toHaveBeenLastCalledWith({ nodeId: "t1", paneId: "t1" }, expect.not.stringContaining("\n"));
    expect(sent).toHaveBeenCalledWith([pick], { message: null, only: true });
  });
});
