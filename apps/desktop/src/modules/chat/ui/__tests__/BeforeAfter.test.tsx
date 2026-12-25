import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browser = vi.hoisted(() => ({ page: {} as Record<string, unknown>, calls: [] as [string, string[][], boolean][], sizes: [] as unknown[] }));
vi.mock("@/lib/tauri/browser-preview", () => ({
  readPageProof: vi.fn(async (slot: string, marks: string[][], picture: boolean, size: { width: number; height: number; zoom: number } | null) => {
    browser.calls.push([slot, marks, picture]);
    browser.sizes.push(size);
    const json = new TextEncoder().encode(JSON.stringify(size ? { ...browser.page, width: size.width, view: size.height, zoom: size.zoom } : browser.page));
    const out = new Uint8Array(4 + json.length + (picture ? 8 : 0));
    new DataView(out.buffer).setUint32(0, json.length, true);
    out.set(json, 4);
    if (picture) new DataView(out.buffer).setUint32(4 + json.length, 4, true);
    return out.buffer;
  }),
}));

import type { Pick } from "@/modules/browser/domain/preview";
import type { TimelineRow } from "../../domain/timeline";
import { LOOKS, LOOK_MS, proofAfter, proofBefore, proofOver, resetProofsForTest } from "@/modules/browser/store/page-proof-store";
import { BeforeAfter, CompareButton } from "@/modules/browser/ui/BeforeAfter";
import { ProofRow, useProofRows } from "../timeline/BrowserRows";

const URL_ = "http://localhost:3000/pricing";
const row = (color: string, size: string) => [color, "none", "", size, ...Array.from({ length: 21 }, () => "0px")];
const page = (h1 = "rgb(0, 0, 0)", foot = "13px", url = URL_) => ({
  url,
  width: 800,
  height: 900,
  view: 600,
  zoom: 1,
  paper: "rgb(1, 2, 3)",
  styles: [row("rgb(0, 0, 0)", "13px"), row(h1, "13px"), row("rgb(0, 0, 0)", foot)],
  root: { t: "body", n: "body", x: "", s: 0, b: [0, 0, 800, 900], c: [{ t: "h1", n: "h1", x: "Hi", s: 1, b: [0, 0, 100, 20], c: [], m: [0] }, { t: "footer", n: "footer", x: "Tax", s: 2, b: [0, 800, 100, 20], c: [] }] },
});
const pick = (url = URL_) => ({ id: "a", url, tag: "h1", note: { slot: "s", owner: "chat", text: "Green", changes: {}, words: null, els: [{ selector: "#t", tag: "h1", name: "h1" }] } }) as unknown as Pick;
const rows = [
  { kind: "user", id: "u1", turnId: "1", text: "", clientRequestId: "m1", attachments: [] },
  { kind: "assistant", id: "a1", turnId: "1", text: "Done" },
  { kind: "user", id: "u2", turnId: "2", text: "", clientRequestId: "m2", attachments: [] },
] as unknown as TimelineRow[];

const ask = vi.fn();
function Chat() {
  const under = useProofRows(rows);
  return (
    <>
      {rows.map((it) => <div key={it.id} data-testid={it.id}>{under.has(it.id) && <ProofRow proof={under.get(it.id)!} />}</div>)}
      <CompareButton slot="s" url={URL_} />
      <BeforeAfter slot="s" onAsk={ask} />
    </>
  );
}
const work = async (after: unknown, only = true) => {
  browser.page = page();
  await act(async () => proofBefore([pick()], { message: "m1", only }));
  browser.page = after as Record<string, unknown>;
  await act(async () => {
    const done = proofAfter("s");
    await vi.advanceTimersByTimeAsync(LOOKS * LOOK_MS);
    await done;
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  resetProofsForTest();
  browser.calls.length = 0;
  browser.sizes.length = 0;
  ask.mockClear();
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("before / after", () => {
  it("puts one line under the reply, which opens the two pictures", async () => {
    render(<Chat />);
    await work(page("rgb(0, 128, 0)", "19px"));
    expect(screen.getByTestId("a1").textContent).toContain("2 changes · 1 not in your notes");
    fireEvent.click(screen.getByRole("button", { name: /2 changes/ }));
    expect(screen.getByAltText("The page before")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^1 ?Heading/, pressed: true })).toBeTruthy();
    expect(screen.getByText("Showing")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^! ?Not in your notes/, pressed: false }));
    expect(screen.getByText("You did not ask for this")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask to undo" }));
    expect(ask.mock.calls[0][0]).toContain("Size 13 → 19");

    const line = screen.getByRole("slider");
    fireEvent.keyDown(line, { key: "Escape" });
    expect(screen.queryByRole("slider")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Before and after" }));
    expect(screen.getByRole("slider")).toBeTruthy();
  });

  it("moves the line by pointer and by arrow keys", async () => {
    render(<Chat />);
    await work(page("rgb(0, 128, 0)"));
    fireEvent.click(screen.getByRole("button", { name: /1 change/ }));
    await act(async () => vi.advanceTimersByTimeAsync(400));
    const line = screen.getByRole("slider");
    vi.spyOn(line.parentElement!, "getBoundingClientRect").mockReturnValue({ left: 0, width: 800 } as DOMRect);
    fireEvent(line.parentElement!, new MouseEvent("pointerdown", { bubbles: true, clientX: 200 }));
    expect(line.getAttribute("aria-valuenow")).toBe("25");
    fireEvent.keyDown(line, { key: "ArrowRight" });
    expect(line.getAttribute("aria-valuenow")).toBe("29");
  });

  it("says when nothing can be seen, and looks again when the page loads later", async () => {
    render(<Chat />);
    await work(page());
    expect(screen.getByText(/No visible change/).parentElement!.textContent).toBe("No visible change on /pricing");
    expect(screen.queryByRole("button", { name: "Before and after" })).toBeNull();
    browser.page = page("rgb(0, 128, 0)");
    await act(async () => {
      const done = proofAfter("s");
      await vi.advanceTimersByTimeAsync(LOOKS * LOOK_MS);
      await done;
    });
    expect(screen.getByText("1 change")).toBeTruthy();
  });

  it("reads the page after at the size it had before, when the browser was resized", async () => {
    render(<Chat />);
    await work({ ...page("rgb(0, 128, 0)", "19px"), width: 1050, view: 700 });
    // Twice at that size: what moves by itself is told from two readings of one layout.
    expect(browser.sizes.filter(Boolean)).toEqual([{ width: 800, height: 600, zoom: 1 }, { width: 800, height: 600, zoom: 1 }]);
    expect(screen.getByTestId("a1").textContent).toContain("2 changes · 1 not in your notes");
    fireEvent.click(screen.getByRole("button", { name: /2 changes/ }));
    expect(screen.getByAltText("The page after").parentElement!.style.backgroundColor).toBe("rgb(1, 2, 3)");
  });

  it("does not take later work, another page or a page no note is on", async () => {
    render(<Chat />);
    await work(page());
    proofOver("s");
    browser.page = page("rgb(0, 128, 0)");
    browser.calls.length = 0;
    await act(async () => proofAfter("s"));
    expect(browser.calls).toEqual([]);

    resetProofsForTest();
    await work(page("rgb(0, 128, 0)", "13px", "http://localhost:3000/other"));
    expect(screen.queryByText(/change/)).toBeNull();
    browser.page = page();
    await act(async () => proofBefore([pick("http://localhost:3000/other")], { message: "m1", only: true }));
    browser.calls.length = 0;
    resetProofsForTest();
    await act(async () => proofAfter("s"));
    expect(browser.calls).toEqual([]);
  });

  it("does not claim it was not asked when other words went with the notes", async () => {
    render(<Chat />);
    await work(page(undefined, "19px"), false);
    fireEvent.click(screen.getByRole("button", { name: /1 change/ }));
    expect(screen.queryByText("You did not ask for this")).toBeNull();
    expect(screen.getByRole("button", { name: /Heading.*no change/ })).toBeTruthy();
  });
});
