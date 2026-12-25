import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({ calls: [] as string[], faults: {} as Record<number, unknown[]>, width: null as number | null }));
vi.mock("@/lib/tauri/browser-preview", () => ({
  browserPreviewSlotSuffix: (slot: string) => slot,
  setEmbeddedBrowserPreviewVisible: vi.fn(async (_slot: string, visible: boolean) => void browser.calls.push(visible ? "show" : "hide")),
  readPageProof: vi.fn(async (_slot: string, _marks: unknown, _picture: boolean, size: { width: number; height: number; check: boolean }) => {
    browser.calls.push(`${size.width}${size.check ? "" : "!"}`);
    const json = new TextEncoder().encode(JSON.stringify({ url: "http://a/pricing", width: browser.width ?? size.width, height: 3000, faults: browser.faults[size.width] ?? [], places: [["b", 1000]] }));
    const out = new Uint8Array(4 + json.length + 8);
    new DataView(out.buffer).setUint32(0, json.length, true);
    out.set(json, 4);
    new DataView(out.buffer).setUint32(4 + json.length, 4, true);
    return out.buffer;
  }),
}));

import type { TimelineRow } from "../../domain/timeline";
import { openSizes, resetSizesForTest, SETTLE_MS } from "@/modules/browser/store/page-sizes-store";
import { AllSizes, AllSizesChip, useSizesView } from "@/modules/browser/ui/AllSizes";
import { SizesRow, useSizeRows } from "../timeline/BrowserRows";

const table = { kind: "wide", tag: "table", name: "table", selector: "table", over: 150, boxes: [[20, 2000, 520, 200]] };
const pick = { kind: "cut", tag: "button", name: "button", selector: "button", over: 9, boxes: [[20, 700, 90, 30]] };
const rows = [{ kind: "user", id: "u1", at: 0 }, { kind: "assistant", id: "a1" }] as unknown as TimelineRow[];
const [ask, open, auto] = [vi.fn(), vi.fn(), vi.fn()];

function Chat({ working = false, other = false }: { working?: boolean; other?: boolean }) {
  const under = useSizeRows("s", rows);
  const { busy } = useSizesView("s", working, other);
  return (
    <>
      <i data-testid="busy">{String(busy)}</i>
      {under.has("a1") && <SizesRow check={under.get("a1")!} />}
      <AllSizesChip slot="s" onAuto={auto} />
      <AllSizes slot="s" agentName="Mio" onAsk={ask} onOpen={open} />
    </>
  );
}
const run = (ms = 1000) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const start = async () => {
  act(() => openSizes("s"));
  await run();
};
const viewer = () => screen.queryByRole("region", { name: "All sizes" });

beforeEach(() => {
  vi.useFakeTimers();
  resetSizesForTest();
  browser.calls.length = 0;
  browser.width = null;
  browser.faults = { 390: [table], 820: [pick] };
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => `blob:${Math.random()}`);
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("All sizes", () => {
  it("hides the live page, then reads it at each size", async () => {
    render(<Chat />);
    act(() => openSizes("s"));
    expect(screen.getByRole("status")).toHaveTextContent("Looking at the page at 3 sizes…");
    expect(screen.getByTestId("busy")).toHaveTextContent("true");
    await run();
    expect(browser.calls).toEqual(["hide", "390", "820", "1440"]);
    expect(screen.getByTestId("busy")).toHaveTextContent("false");
    expect(screen.getAllByRole("img").map((img) => img.getAttribute("alt"))).toEqual(["The page on mobile", "The page on tablet", "The page on desktop"]);
  });

  it("goes from problem to problem, scrolls all three and asks for the fix", async () => {
    const { container } = render(<Chat />);
    await start();
    const layers = () => Array.from(container.querySelectorAll<HTMLElement>(".al-layer"), (el) => el.style.transform);
    expect(viewer()).toHaveTextContent("Table 150 px too wide · Mobile");
    expect(viewer()).toHaveTextContent("1 of 2");
    const first = layers();
    expect(first.every((it) => it !== "translateY(0px)")).toBe(true);
    fireEvent.keyDown(viewer()!, { key: "ArrowRight" });
    expect(viewer()).toHaveTextContent("Button text cut off · Tablet");
    expect(layers()).not.toEqual(first);
    const second = layers();
    fireEvent.keyDown(viewer()!, { key: "ArrowDown" });
    expect(layers().every((it, i) => it !== second[i])).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Ask Mio to fix both" }));
    expect(ask.mock.calls[0][0]).toContain("On mobile (390 px) the table `table` is 150 px wider than the screen.");
    expect(screen.getByRole("button", { name: "In your message" })).toBeDisabled();
  });

  it("looks again when the agent is done with the fix, and says so under the reply", async () => {
    const { rerender } = render(<Chat />);
    await start();
    fireEvent.click(screen.getByRole("button", { name: "Ask Mio to fix both" }));
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: /3 sizes · 2 problems/ })).toBeInTheDocument();
    browser.faults = {};
    browser.calls.length = 0;
    rerender(<Chat working />);
    rerender(<Chat />);
    await run(SETTLE_MS + 1000);
    // The human sees the live page: it is not taken away.
    expect(browser.calls).toEqual(["390", "820", "1440"]);
    fireEvent.click(screen.getByRole("button", { name: /3 sizes · all fit/ }));
    expect(viewer()).toHaveTextContent("All 3 sizes fit");
  });

  it("does not look again when nobody asked for a fix", async () => {
    const { rerender } = render(<Chat working />);
    rerender(<Chat />);
    await run(SETTLE_MS + 1000);
    expect(browser.calls).toEqual([]);
  });

  it("opens one size from its caption, and goes back to Auto from the chip", async () => {
    render(<Chat />);
    await start();
    fireEvent.click(screen.getByRole("button", { name: /^Tablet/ }));
    expect(open).toHaveBeenCalledWith("tablet");
    expect(viewer()).toBeNull();
    await start();
    fireEvent.click(screen.getByTitle("Back to Auto"));
    expect(auto).toHaveBeenCalledOnce();
    expect(viewer()).toBeNull();
  });

  it("stops when it is closed halfway, and when another viewer takes the page", async () => {
    const { rerender } = render(<Chat />);
    act(() => openSizes("s"));
    fireEvent.keyDown(viewer()!, { key: "Escape" });
    await run();
    expect(browser.calls).toEqual([]);
    expect(screen.getByTestId("busy")).toHaveTextContent("false");
    await start();
    rerender(<Chat other />);
    expect(viewer()).toBeNull();
  });

  it("says when the page did not take a size, and tries again", async () => {
    browser.width = 1000;
    render(<Chat />);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await start();
    expect(viewer()).toHaveTextContent("Lotus could not read this page at every size");
    expect(screen.queryByRole("button", { name: /3 sizes/ })).toBeNull();
    browser.width = null;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await run();
    expect(viewer()).toHaveTextContent("Table 150 px too wide");
  });
});
