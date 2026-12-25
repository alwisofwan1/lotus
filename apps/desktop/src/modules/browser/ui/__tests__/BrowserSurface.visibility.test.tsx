import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The native browser, as calls in order: what the user would see is the last show/hide.
const calls: string[] = [];
type Load = { label: string; phase: "started" | "finished"; url?: string; file?: string };
const loadListeners: ((load: Load) => void)[] = [];
const titleListeners: ((label: string, title: string) => void)[] = [];
type AgentView = { label: string; id: string; view: Record<string, unknown> };
const viewListeners: ((request: AgentView) => void)[] = [];
const viewAnswers: [string, Record<string, unknown>][] = [];
type AgentPage = { label: string; slot: string; url: string };
const pageListeners: ((page: AgentPage) => void)[] = [];
type Download = { label: string; id: string; name: string; phase: "started" | "finished" | "failed" };
const downloadListeners: ((download: Download) => void)[] = [];
const zoomKeyListeners: ((label: string, step: 1 | -1 | 0) => void)[] = [];
type DialogNote = { label: string; id: string; phase: "open" | "closed"; kind?: string; message?: string; value?: string | null; origin?: string; agent?: string | null; still?: string };
const dialogListeners: ((note: DialogNote) => void)[] = [];
// What the page's collector holds: the problems panel reads it (#375).
let pageLogs: Record<string, unknown>[] = [];
vi.mock("@/lib/tauri/browser-preview", () => ({
  openEmbeddedBrowserPreview: vi.fn(async (_url: string, _b: unknown, slot: string) => {
    calls.push(`open ${slot}`);
    return { label: slot, url: _url, reused: false, reachable: true };
  }),
  setEmbeddedBrowserPreviewVisible: vi.fn(async (slot: string, visible: boolean) => {
    calls.push(`${visible ? "show" : "hide"} ${slot}`);
  }),
  captureEmbeddedBrowserPreview: vi.fn(async () => "data:image/png;base64,AA=="),
  syncEmbeddedBrowserPreviewBounds: vi.fn(async () => {}),
  closeEmbeddedBrowserPreview: vi.fn(async () => {}),
  reloadEmbeddedBrowserPreview: vi.fn(async (slot: string) => {
    calls.push(`reload ${slot}`);
  }),
  listenBrowserPreviewFindKey: vi.fn(async () => () => {}),
  listenBrowserDownload: vi.fn(async (fn: (download: Download) => void) => {
    downloadListeners.push(fn);
    return () => {};
  }),
  showBrowserDownload: vi.fn(async () => {}),
  listenBrowserDialog: vi.fn(async (fn: (note: DialogNote) => void) => {
    dialogListeners.push(fn);
    return () => {};
  }),
  answerBrowserDialog: vi.fn(async () => {}),
  openBrowserDialogs: vi.fn(async () => []),
  listenBrowserPreviewZoomKey: vi.fn(async (fn: (label: string, step: 1 | -1 | 0) => void) => {
    zoomKeyListeners.push(fn);
    return () => {};
  }),
  listenBrowserPreviewTitle: vi.fn(async (onTitle: (label: string, title: string) => void) => {
    titleListeners.push(onTitle);
    return () => titleListeners.splice(titleListeners.indexOf(onTitle), 1);
  }),
  findInEmbeddedBrowserPreview: vi.fn(async () => ({ count: 0, index: -1, capped: false })),
  clearEmbeddedBrowserPreviewFind: vi.fn(async () => {}),
  listenBrowserPreviewLoad: vi.fn(async (onLoad: (load: Load) => void) => {
    loadListeners.push(onLoad);
    return () => loadListeners.splice(loadListeners.indexOf(onLoad), 1);
  }),
  browserPreviewReachable: vi.fn(async () => "ok"),
  browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
  goBackEmbeddedBrowserPreview: vi.fn(async () => {}),
  goForwardEmbeddedBrowserPreview: vi.fn(async () => {}),
  designCommand: vi.fn(async () => {}),
  listenBrowserDesign: vi.fn(async () => () => {}),
  getBrowserReadGrant: vi.fn(async () => null),
  setBrowserReadGrant: vi.fn(async () => null),
  listenBrowserReadGrant: vi.fn(async () => () => {}),
  listenBrowserReading: vi.fn(async () => () => {}),
  listenBrowserAgentNavigate: vi.fn(async () => () => {}),
  listenBrowserAgentPage: vi.fn(async (fn: (page: AgentPage) => void) => {
    pageListeners.push(fn);
    return () => pageListeners.splice(pageListeners.indexOf(fn), 1);
  }),
  listenBrowserAgentOpen: vi.fn(async () => () => {}),
  listenBrowserAgentView: vi.fn(async (onView: (request: AgentView) => void) => {
    viewListeners.push(onView);
    return () => viewListeners.splice(viewListeners.indexOf(onView), 1);
  }),
  answerBrowserAgentView: vi.fn(async (id: string, view: Record<string, unknown>) => {
    viewAnswers.push([id, view]);
    return true;
  }),
  inspectEmbeddedBrowserPreview: vi.fn(async () => {}),
  readBrowserPageLogs: vi.fn(async () => ({ url: "http://localhost:3000/orders", entries: pageLogs, maxSeq: pageLogs.length })),
  listenBrowserAgentStatus: vi.fn(async () => () => {}),
  bindBrowserAgent: vi.fn(async () => {}),
  getBrowserAgentState: vi.fn(async () => null),
  pauseBrowserAgent: vi.fn(async () => {}),
  answerBrowserAgent: vi.fn(async () => true),
  listenBrowserAgentAsk: vi.fn(async () => () => {}),
  listenBrowserAgentAskDone: vi.fn(async () => () => {}),
}));
vi.mock("../../store/useNoteDictation", () => ({ useNoteDictation: () => () => {} }));
vi.mock("@/lib/tauri-api", () => ({ openExternalLink: vi.fn(), openPathReference: vi.fn() }));

import { BrowserSurface, STALL_MS } from "../BrowserSurface";
import { PageChips } from "../PageChips";
import { SurfaceVisible } from "@/lib/surface-visible";
import { answerBrowserDialog, goBackEmbeddedBrowserPreview, inspectEmbeddedBrowserPreview, openBrowserDialogs, openEmbeddedBrowserPreview, showBrowserDownload } from "@/lib/tauri/browser-preview";
import { readQuotes, writeQuotes } from "@/modules/chat/domain/quotes";

/** One tab of a chat's Preview, as ChatStage draws it. */
function ChatStage({ threadId, ...rest }: { threadId: string } & Omit<React.ComponentProps<typeof BrowserSurface>, "slot" | "reader">) {
  const ask = (text: string) => writeQuotes(threadId, [...readQuotes(threadId), { id: "q", text, at: 1 }]);
  return <BrowserSurface slot={threadId} reader={{ kind: "chat", id: threadId }} onAsk={ask} {...rest} />;
}

// jsdom has no layout: the page box and any popup report the rect they are given here.
const rect = (x: number, y: number, width: number, height: number) =>
  ({ x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON() {} }) as DOMRect;
// Kept off the DOM, so moving a popup is a layout change only, as an exit animation is.
const rects = new WeakMap<Element, [number, number, number, number]>();
let restore: () => void;
beforeEach(() => {
  calls.length = 0;
  loadListeners.length = 0;
  titleListeners.length = 0;
  pageListeners.length = 0;
  viewListeners.length = 0;
  zoomKeyListeners.length = 0;
  downloadListeners.length = 0;
  dialogListeners.length = 0;
  pageLogs = [];
  viewAnswers.length = 0;
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.classList.contains("chat-stage-page")) return rect(600, 40, 600, 600);
    const el = this as HTMLElement;
    const r = rects.get(el);
    if (r && el.style.display !== "none" && !el.classList.contains("closed")) return rect(...r);
    return rect(0, 0, 0, 0);
  };
  restore = () => (Element.prototype.getBoundingClientRect = original);
});
afterEach(() => {
  restore();
  document.querySelectorAll("[data-rect]").forEach((n) => n.remove());
});

const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
});
/** Waits past any frame or poll the stage uses to notice a change. */
const settle = () => act(async () => {
  await new Promise((r) => setTimeout(r, 400));
});
/** Whether the native browser is drawn: opening draws it, then the last show or hide wins. */
const shown = (slot: string) => calls.filter((c) => c.endsWith(` ${slot}`) && /^(show|hide|open) /.test(c)).at(-1)?.startsWith("hide") ? "hidden" : "visible";

function stage(threadId: string) {
  return render(<ChatStage threadId={threadId} url="http://localhost:3000" detected={null} onNavigate={() => {}} onNotes={() => {}} />);
}

function popup(): HTMLElement {
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  menu.dataset.rect = "";
  rects.set(menu, [700, 100, 200, 200]);
  document.body.appendChild(menu);
  return menu;
}

describe("ChatStage bar", () => {
  it("draws its address bar in the Workbench header's slot, and above the page without one", async () => {
    const view = render(
      <aside className="chat-changes">
        <div className="chat-drawer-slot" data-testid="slot" />
        <ChatStage threadId="t-slot" url="http://localhost:3000" detected={null} onNavigate={() => {}} onNotes={() => {}} />
      </aside>,
    );
    await flush();
    expect(view.getByTestId("slot").querySelector('input[aria-label="Address"]')).not.toBeNull();
    expect(view.container.querySelectorAll('input[aria-label="Address"]')).toHaveLength(1);
    view.unmount();

    const alone = stage("t-alone");
    await flush();
    expect(alone.container.querySelector('.chat-stage > form input[aria-label="Address"]')).not.toBeNull();
  });
});

describe("ChatStage visibility", () => {
  it("hides when its surface is hidden (another mode, a parked shell) and comes back after", async () => {
    const at = (visible: boolean) => (
      <SurfaceVisible visible>
        <SurfaceVisible visible={visible}>
          <ChatStage threadId="t-mode" url="http://localhost:3000" detected={null} onNavigate={() => {}} onNotes={() => {}} />
        </SurfaceVisible>
      </SurfaceVisible>
    );
    const view = render(at(true));
    await flush();
    expect(shown("t-mode")).toBe("visible");

    view.rerender(at(false));
    await flush();
    expect(shown("t-mode")).toBe("hidden");

    view.rerender(at(true));
    await flush();
    expect(shown("t-mode")).toBe("visible");
  });

  it("steps aside for a popup over the page and comes back when it is removed", async () => {
    stage("t-removed");
    await flush();
    expect(shown("t-removed")).toBe("visible");

    const menu = popup();
    await settle();
    expect(shown("t-removed")).toBe("hidden");

    menu.remove();
    await settle();
    expect(shown("t-removed")).toBe("visible");
  });

  it("ignores a menu left open in a mode nobody can see, and shows each new address live", async () => {
    // jsdom has no checkVisibility: stand in for WebKit's, which says no under an inactive mode.
    const proto = Element.prototype as Element & { checkVisibility?: () => boolean };
    proto.checkVisibility = function (this: Element) {
      return !this.closest("[data-unseen]");
    };
    try {
      const mode = document.createElement("div");
      mode.dataset.unseen = "";
      mode.dataset.rect = "";
      document.body.appendChild(mode);
      mode.appendChild(popup());
      const view = stage("t-unseen");
      await settle();
      expect(shown("t-unseen")).toBe("visible");
      view.rerender(<ChatStage threadId="t-unseen" url="https://example.com/" detected={null} onNavigate={() => {}} onNotes={() => {}} />);
      await settle();
      expect(shown("t-unseen")).toBe("visible");
      expect(screen.queryByRole("img", { hidden: true })).toBeNull();
    } finally {
      delete (proto as { checkVisibility?: unknown }).checkVisibility;
    }
  });

  it("comes back when a popup closes in place, by style or class, without leaving the DOM", async () => {
    stage("t-style");
    await flush();
    const menu = popup();
    await settle();
    expect(shown("t-style")).toBe("hidden");

    menu.style.display = "none";
    await settle();
    expect(shown("t-style")).toBe("visible");

    menu.style.display = "";
    await settle();
    expect(shown("t-style")).toBe("hidden");

    menu.classList.add("closed");
    await settle();
    expect(shown("t-style")).toBe("visible");
  });

  it("comes back when a popup slides away without any DOM change (an exit animation)", async () => {
    stage("t-moved");
    await flush();
    const menu = popup();
    await settle();
    expect(shown("t-moved")).toBe("hidden");

    // Only layout changes: nothing a MutationObserver sees.
    rects.set(menu, [0, 0, 100, 100]);
    await settle();
    expect(shown("t-moved")).toBe("visible");
  });
});

describe("ChatStage loading", () => {
  it("navigates to a new address in place, never hiding the browser between the two", async () => {
    const view = stage("t-nav");
    await flush();
    calls.length = 0;
    view.rerender(<ChatStage threadId="t-nav" url="https://example.com/" detected={null} onNavigate={() => {}} onNotes={() => {}} />);
    await flush();
    expect(calls).toContain("open t-nav");
    expect(calls).not.toContain("hide t-nav");
  });

  it("does not load a chat's page after leaving it while the address was being checked", async () => {
    const { browserPreviewReachable } = await import("@/lib/tauri/browser-preview");
    let answer!: (reach: "ok") => void;
    vi.mocked(browserPreviewReachable).mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const view = stage("t-gone");
    view.unmount();
    await act(async () => answer("ok"));
    await flush();
    expect(calls).not.toContain("open t-gone");
    expect(shown("t-gone")).toBe("hidden");
  });

  it("says at once that a host does not exist, and keeps the last page out of sight", async () => {
    const { browserPreviewReachable } = await import("@/lib/tauri/browser-preview");
    vi.mocked(browserPreviewReachable).mockResolvedValueOnce("unknown-host");
    render(<ChatStage threadId="t-typo" url="https://gogle.invalid/" detected={null} onNavigate={() => {}} onNotes={() => {}} />);
    await settle();
    expect(screen.getByText("Can't find gogle.invalid. Check the address or your connection.")).toBeTruthy();
    expect(calls).not.toContain("open t-typo");
    expect(shown("t-typo")).toBe("hidden");
  });

  const emit = (slot: string, phase: Load["phase"]) => act(() => loadListeners.forEach((l) => l({ label: `lotus-browser-embed-main--${slot}`, phase })));
  const reloads = (slot: string) => calls.filter((c) => c === `reload ${slot}`).length;

  it("holds Reload while a page is on its way, so a second press cannot cancel it", async () => {
    stage("t-load");
    await flush();
    const busy = screen.getByRole("button", { name: "Loading" });
    expect(busy).toHaveProperty("disabled", true);
    fireEvent.click(busy);
    expect(reloads("t-load")).toBe(0);

    emit("t-load", "started");
    emit("t-load", "finished");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    fireEvent.click(screen.getByRole("button", { name: "Loading" }));
    expect(reloads("t-load")).toBe(1);

    // Another chat's page finishing says nothing about this one.
    emit("t-other", "finished");
    expect(screen.getByRole("button", { name: "Loading" })).toBeTruthy();
  });

  it("shows Reload beside Back and Forward, outside the address field that hides its buttons until hover", async () => {
    stage("t-bar");
    await flush();
    emit("t-bar", "started");
    emit("t-bar", "finished");
    const reload = screen.getByRole("button", { name: "Reload" });
    expect(reload.closest(".chat-stage-addr")).toBeNull();
    expect(reload.previousElementSibling?.getAttribute("aria-label")).toBe("Forward");
  });

  it("says a load that never finishes is stalled, and Reload loads it again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stage("t-stall");
      await flush();
      act(() => {
        vi.advanceTimersByTime(STALL_MS);
      });
      expect(screen.getByRole("button", { name: /Couldn't load · Retry/ })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Couldn't load · Retry/ }));
      expect(reloads("t-stall")).toBe(1);
      expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("zooms only its own page on ⌘+ / ⌘− / ⌘0 pressed inside the page", async () => {
    stage("t-zoomkey");
    await flush();
    const press = (label: string, step: 1 | -1 | 0) => act(() => zoomKeyListeners.forEach((l) => l(label, step)));
    press("lotus-browser-embed-main--t-other", 1);
    expect(screen.queryByTitle(/Back to 100%/)).toBeNull();
    press("lotus-browser-embed-main--t-zoomkey", 1);
    expect(screen.getByTitle(/Back to 100%/).textContent).toBe("110%");
    press("lotus-browser-embed-main--t-zoomkey", -1);
    press("lotus-browser-embed-main--t-zoomkey", -1);
    expect(screen.getByTitle(/Back to 100%/).textContent).toBe("90%");
    press("lotus-browser-embed-main--t-zoomkey", 0);
    expect(screen.queryByTitle(/Back to 100%/)).toBeNull();
  });

  it("shows its own download while it saves, then Show, until the next page loads", async () => {
    stage("t-dl");
    await flush();
    const tell = (d: Partial<Download>) =>
      act(() => downloadListeners.forEach((l) => l({ label: "lotus-browser-embed-main--t-dl", id: "d1", name: "report.pdf", phase: "started", ...d })));
    tell({ label: "lotus-browser-embed-main--t-other" });
    expect(screen.queryByText("report.pdf")).toBeNull();
    tell({});
    expect(screen.getByTitle("Saving to Downloads").textContent).toContain("report.pdf");
    tell({ phase: "finished" });
    fireEvent.click(screen.getByRole("button", { name: /report\.pdf · Show/ }));
    await flush();
    expect(showBrowserDownload).toHaveBeenCalledWith("d1");
    emit("t-dl", "started");
    expect(screen.queryByText("report.pdf")).toBeNull();
  });

  it("floats the page's confirm over the page, with the bar out of reach; ↩ answers OK", async () => {
    stage("t-ask");
    await flush();
    const ask = (note: Partial<DialogNote>) =>
      act(() =>
        dialogListeners.forEach((l) =>
          l({ label: "lotus-browser-embed-main--t-ask", id: "q1", phase: "open", kind: "confirm", message: "Delete “Orbit”?", value: null, origin: "localhost:3000", agent: null, ...note }),
        ),
      );
    ask({ label: "lotus-browser-embed-main--t-other" });
    expect(screen.queryByRole("dialog")).toBeNull();
    ask({ still: "data:image/jpeg;base64,AAAA" });
    const strip = screen.getByRole("dialog", { name: "localhost:3000 asks" });
    // The page as it was when it asked, under the card: the waiting page cannot draw one itself.
    expect(document.querySelector(".chat-stage-frame")).toHaveAttribute("src", "data:image/jpeg;base64,AAAA");
    expect(strip.textContent).toContain("Delete “Orbit”?");
    expect(strip.closest(".chat-stage-page")).not.toBeNull();
    expect(screen.getByRole("form", { name: "Preview address" })).toHaveAttribute("inert");
    fireEvent.keyDown(screen.getByRole("button", { name: "OK" }), { key: "Enter" });
    await flush();
    expect(answerBrowserDialog).toHaveBeenCalledWith("q1", true, undefined);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("form", { name: "Preview address" })).not.toHaveAttribute("inert");
  });

  it("shows a question the page asked before the Preview mounted, since the page still waits", async () => {
    vi.mocked(openBrowserDialogs).mockResolvedValueOnce([
      { label: "lotus-browser-embed-main--t-other", id: "x0", kind: "alert", message: "Not here", value: null, origin: "", agent: null },
      { label: "lotus-browser-embed-main--t-late", id: "x1", kind: "confirm", message: "Leave this page?", value: null, origin: "localhost:3000", agent: null },
    ]);
    stage("t-late");
    await flush();
    const card = screen.getByRole("dialog", { name: "localhost:3000 asks" });
    expect(card.textContent).toContain("Leave this page?");
    // ⇧Tab from the first stop goes round to the last; ↩ on a focused Cancel is Cancel.
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(screen.getByRole("button", { name: "OK" })).toHaveFocus();
    cancel.focus();
    fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "OK" })).toHaveFocus();
    cancel.focus();
    fireEvent.keyDown(cancel, { key: "Enter" });
    await flush();
    expect(answerBrowserDialog).toHaveBeenCalledWith("x1", false, undefined);
  });

  it("asks for the camera with Allow and Don't allow, and a stray ↩ does not allow it", async () => {
    stage("t-cam");
    await flush();
    act(() =>
      dialogListeners.forEach((l) =>
        l({ label: "lotus-browser-embed-main--t-cam", id: "m1", phase: "open", kind: "media", message: "Use your camera?", value: null, origin: "meet.example.com", agent: null }),
      ),
    );
    const card = screen.getByRole("dialog", { name: "meet.example.com asks" });
    expect(card.textContent).toContain("For this site until Lotus quits");
    const no = screen.getByRole("button", { name: "Don't allow" });
    expect(no).toHaveFocus();
    expect(screen.getByRole("button", { name: "Allow" })).toBeInTheDocument();
    fireEvent.keyDown(no, { key: "Enter" });
    await flush();
    expect(answerBrowserDialog).toHaveBeenCalledWith("m1", false, undefined);
  });

  it("shows a long prompt whole, with its field, and names the agent that caused it", async () => {
    stage("t-prompt");
    await flush();
    const long = "Deploy notes for acme-web 2.14. ".repeat(5);
    act(() =>
      dialogListeners.forEach((l) =>
        l({ label: "lotus-browser-embed-main--t-prompt", id: "p1", phase: "open", kind: "prompt", message: long, value: "Orbit", origin: "localhost:3000", agent: "Nia" }),
      ),
    );
    const strip = screen.getByRole("dialog", { name: "localhost:3000 asks" });
    expect(strip.textContent).toContain("Deploy notes for acme-web 2.14.");
    expect(screen.getByText("Nia waits for you")).toBeInTheDocument();
    const field = screen.getByRole("textbox", { name: "Answer" });
    expect(field).toHaveValue("Orbit");
    fireEvent.change(field, { target: { value: "Fix login (TKT-123)" } });
    fireEvent.keyDown(field, { key: "Escape" });
    await flush();
    expect(answerBrowserDialog).toHaveBeenCalledWith("p1", false, "Fix login (TKT-123)");
    // The page's own end of the dialog also clears it.
    act(() => dialogListeners.forEach((l) => l({ label: "lotus-browser-embed-main--t-prompt", id: "p2", phase: "open", kind: "alert", message: "Saved.", value: null, origin: "", agent: null })));
    expect(screen.getByRole("alertdialog").textContent).toContain("Saved.");
    act(() => dialogListeners.forEach((l) => l({ label: "lotus-browser-embed-main--t-prompt", id: "p2", phase: "closed" })));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows a failed Back as one red chip, and Retry goes back again", async () => {
    const back = vi.mocked(goBackEmbeddedBrowserPreview);
    stage("t-fail");
    await flush();
    back.mockRejectedValueOnce(new Error("no page"));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await flush();
    const chip = screen.getByRole("button", { name: /Couldn't go back · Retry/ });
    fireEvent.click(chip);
    await flush();
    expect(back).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
  });

  it("shows the page's name with its address beside it, and drops the name when another page loads", async () => {
    stage("t-title");
    await flush();
    const name = (label: string, title: string) => act(() => titleListeners.forEach((l) => l(label, title)));
    name("lotus-browser-embed-main--t-other", "Somebody else");
    expect(document.querySelector(".chat-stage-where")).toBeNull();

    name("lotus-browser-embed-main--t-title", "Acme Dashboard");
    expect(document.querySelector(".chat-stage-where-title")?.textContent).toBe("Acme Dashboard");
    expect(document.querySelector(".chat-stage-where-host")?.textContent).toBe("localhost:3000");
    // The address is still the field a click lands in.
    expect(screen.getByRole("combobox", { name: "Address" })).toHaveAttribute("data-under");

    act(() => loadListeners.forEach((l) => l({ label: "lotus-browser-embed-main--t-title", phase: "started", url: "http://localhost:3000/settings" })));
    expect(document.querySelector(".chat-stage-where")).toBeNull();
    expect(screen.getByRole("combobox", { name: "Address" })).not.toHaveAttribute("data-under");
  });

  it("takes an agent's view change for its own browser only, and says what it now shows", async () => {
    stage("t-view");
    await flush();
    const ask = (label: string, id: string, view: Record<string, unknown>) => act(() => viewListeners.forEach((l) => l({ label, id, view })));
    ask("lotus-browser-embed-main--t-other", "x", { mode: "mobile" });
    expect(viewAnswers).toEqual([]);

    ask("lotus-browser-embed-main--t-view", "v1", { mode: "mobile", rotated: true });
    expect(viewAnswers).toEqual([["v1", { mode: "mobile", rotated: true, zoom: "fit", width: 844, height: 390 }]]);
    // The bar shows the same chip as when the human picks it, and one click undoes it.
    fireEvent.click(screen.getByTitle("Back to Auto"));

    ask("lotus-browser-embed-main--t-view", "v2", { zoom: 1.5 });
    expect(viewAnswers[1]).toEqual(["v2", { mode: "auto", rotated: false, zoom: 1.5, width: 400, height: 400 }]);
    expect(screen.getByTitle(/Back to 100%/)).toHaveTextContent("150%");
  });

  it("turns the address into a command bar: typing offers search first, Enter runs the pick", async () => {
    const onNavigate = vi.fn();
    render(<ChatStage threadId="t-cmd" url="http://localhost:3000" detected={null} onNavigate={onNavigate} onNotes={() => {}} />);
    await flush();
    const address = screen.getByRole("combobox", { name: "Address" });
    fireEvent.focus(address);
    // A click alone opens no list, so the page does not step aside.
    expect(screen.queryByRole("listbox")).toBeNull();

    fireEvent.change(address, { target: { value: "react hooks" } });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Search the web for “react hooks”");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(address).toHaveAttribute("aria-activedescendant", options[0].id);

    fireEvent.submit(address.closest("form")!);
    expect(onNavigate).toHaveBeenCalledWith("https://www.google.com/search?q=react%20hooks");
  });

  it("moves through the list with the arrows and goes to an address", async () => {
    const onNavigate = vi.fn();
    render(<ChatStage threadId="t-cmd2" url="http://localhost:3000" detected={null} onNavigate={onNavigate} onNotes={() => {}} />);
    await flush();
    const address = screen.getByRole("combobox", { name: "Address" });
    fireEvent.focus(address);
    fireEvent.change(address, { target: { value: "example.com" } });
    expect(screen.getAllByRole("option")[0]).toHaveTextContent("Go to example.com");
    fireEvent.keyDown(address, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(address, { key: "ArrowUp" });
    fireEvent.submit(address.closest("form")!);
    expect(onNavigate).toHaveBeenCalledWith("https://example.com");
  });
});

describe("ChatStage page problems", () => {
  const loaded = (slot: string, phase: Load["phase"] = "finished") =>
    act(() => loadListeners.forEach((l) => l({ label: `lotus-browser-embed-main--${slot}`, phase, url: "http://localhost:3000/orders" })));
  const typeError = { seq: 2, ts: 900, kind: "error", message: "TypeError: Cannot read properties of undefined (reading 'map')", stack: "TypeError: x\n    at OrdersTable (http://localhost:3000/src/orders-table.tsx:42:18)" };
  const failed = { seq: 3, ts: 1000, kind: "network", method: "GET", url: "http://localhost:3000/api/orders?page=1", status: 500, ok: false, durationMs: 312 };

  it("adds nothing to the bar for a page that only logs", async () => {
    pageLogs = [{ seq: 1, ts: 1, kind: "console", level: "log", text: "booted" }];
    stage("t-quiet");
    await flush();
    await loaded("t-quiet");
    await flush();
    expect(screen.queryByRole("button", { name: /problem|warning/ })).toBeNull();
  });

  it("shows a chip once the page breaks; it opens the panel, and Ask agent puts the problem in this chat's composer", async () => {
    localStorage.clear();
    pageLogs = [{ seq: 1, ts: 1, kind: "console", level: "log", text: "booted" }, typeError, failed];
    stage("t-broke");
    await flush();
    await loaded("t-broke");
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "2 problems" }));
    const panel = screen.getByRole("region", { name: "Page problems" });
    expect(panel.textContent).toContain("TypeError: Cannot read properties of undefined (reading 'map')");
    expect(panel.textContent).toContain("orders-table.tsx:42");
    expect(panel.textContent).toContain("GET /api/orders?page=1");

    fireEvent.click(screen.getAllByRole("button", { name: "Ask agent" })[1]);
    const [quote] = readQuotes("t-broke");
    expect(quote.text).toMatch(/^A problem on the page localhost:3000\/orders:\nError: TypeError/);
    expect(quote.text).toContain("Requests that failed near it: GET /api/orders?page=1 → 500 (312 ms)");

    fireEvent.click(screen.getByRole("button", { name: /Web Inspector/ }));
    expect(inspectEmbeddedBrowserPreview).toHaveBeenCalledWith("t-broke");
  });

  it("opens and closes the panel with ⌥⌘J, also on a page with no problem", async () => {
    stage("t-keys");
    await flush();
    await loaded("t-keys");
    // `code`: ⌥ turns the J into "∆" on a Mac.
    const press = () => fireEvent.keyDown(window, { key: "∆", code: "KeyJ", metaKey: true, altKey: true });
    press();
    expect(screen.getByRole("region", { name: "Page problems" }).textContent).toContain("No problems on this page.");
    press();
    expect(screen.queryByRole("region", { name: "Page problems" })).toBeNull();
  });

  it("drops the chip when the next page starts", async () => {
    pageLogs = [typeError];
    stage("t-next");
    await flush();
    await loaded("t-next");
    await flush();
    expect(screen.getByRole("button", { name: "1 problem" })).toBeTruthy();
    pageLogs = [];
    await loaded("t-next", "started");
    expect(screen.queryByRole("button", { name: "1 problem" })).toBeNull();
  });
});

describe("a page an agent opened while the Preview was closed", () => {
  it("is shown as it is, not loaded again", async () => {
    // Another chat's Preview is up and hears that Lotus loaded a page for chat "bg".
    const other = stage("other-chat");
    await flush();
    act(() => pageListeners.forEach((fn) => fn({ label: "x--bg", slot: "bg", url: "http://localhost:4000/a" })));
    other.unmount();

    render(<ChatStage threadId="bg" url="http://localhost:4000/a" detected={null} onNavigate={() => {}} onNotes={() => {}} />);
    await flush();
    expect(calls).not.toContain("open bg");
    expect(calls.at(-1)).toBe("show bg");
  });

  it("moves a hidden bar to the agent's address without a second load", async () => {
    const onNavigate = vi.fn();
    render(
      <SurfaceVisible visible={false}>
        <ChatStage threadId="hid" url="http://localhost:3000" detected={null} onNavigate={onNavigate} onNotes={() => {}} />
      </SurfaceVisible>,
    );
    await flush();
    act(() => pageListeners.forEach((fn) => fn({ label: "x--hid", slot: "hid", url: "http://localhost:4000/b" })));
    expect(onNavigate).toHaveBeenCalledWith("http://localhost:4000/b");
    expect(calls).not.toContain("open hid");
  });
});

describe("a page faster than the call that opens it", () => {
  // Seen 2026-12-23: a local page finished in 14 ms, before the open call answered, and the bar
  // then showed "Loading…" over a loaded page.
  it("does not stay in loading", async () => {
    vi.mocked(openEmbeddedBrowserPreview).mockImplementationOnce(async (url, _bounds, slot) => {
      const at = { label: `main--${slot}`, url };
      loadListeners.forEach((on) => on({ ...at, phase: "started" }));
      loadListeners.forEach((on) => on({ ...at, phase: "finished" }));
      return { label: at.label, url, reused: false, reachable: true };
    });
    const { container } = stage("fast-page");
    await flush();
    expect(loadListeners.length).toBeGreaterThan(0);
    expect(calls.at(-1)).toBe("show fast-page");
    expect(container.ownerDocument.querySelector(".chat-stage-progress")).toBeNull();
  });
});

describe("a file from this computer", () => {
  it("shows its own address in the bar and on the page card, never the localhost one", async () => {
    const file = "file:///Users/dev/my%20site/a.html";
    const onShown = vi.fn();
    render(<BrowserSurface slot="t-file" url={file} detected={null} onNavigate={vi.fn()} onNotes={vi.fn()} onShown={onShown} />);
    await act(async () => {});
    const label = "lotus-browser-embed-main--t-file";
    act(() => {
      loadListeners.forEach((on) => on({ label, phase: "finished", url: "http://127.0.0.1:9877/__local/out-1/a.html", file }));
      titleListeners.forEach((on) => on(label, "My site"));
    });
    expect(onShown).toHaveBeenLastCalledWith({ url: file, title: "My site" });
    expect(document.body.innerHTML).not.toContain("__local");
    render(<PageChips page={{ url: file, title: "My site" }} selected={null} />);
    expect(screen.getAllByText("/Users/dev/my site/a.html").length).toBeGreaterThan(0);
  });
});
