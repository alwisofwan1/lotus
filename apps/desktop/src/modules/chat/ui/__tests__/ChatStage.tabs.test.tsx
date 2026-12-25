import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Every event of the native browser, by its listener's name.
const on = vi.hoisted(() => new Map<string, ((...args: never[]) => void)[]>());
const calls = vi.hoisted(() => [] as string[]);
const answers = vi.hoisted(() => [] as { slot: string | null; closed: number; tabs: { slot: string; owner: string; onScreen: boolean; title: string }[] }[]);
vi.mock("@/lib/tauri/browser-preview", () => {
  const listen = (name: string) => async (fn: (...args: never[]) => void) => {
    on.set(name, [...(on.get(name) ?? []), fn]);
    return () => on.set(name, (on.get(name) ?? []).filter((it) => it !== fn));
  };
  const names = ["PreviewFindKey", "Download", "Dialog", "PreviewZoomKey", "PreviewTitle", "PreviewLoad", "ReadGrant", "Reading", "AgentNavigate", "AgentPage", "AgentOpen", "AgentView", "AgentTabs", "AgentStatus", "AgentAsk", "AgentAskDone", "Design", "PageClosed", "PageMade"];
  const quiet = ["syncEmbeddedBrowserPreviewBounds", "setEmbeddedBrowserPreviewZoom", "setEmbeddedBrowserPreviewVisible", "reloadEmbeddedBrowserPreview", "designCommand", "holdBrowserPage"];
  return {
    ...Object.fromEntries(names.map((name) => [`listenBrowser${name}`, listen(name)])),
    ...Object.fromEntries(quiet.map((name) => [name, async () => {}])),
    browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
    browserPreviewReachable: async () => "ok",
    captureEmbeddedBrowserPreview: async () => null,
    openBrowserDialogs: async () => [],
    listBrowserPages: async () => [],
    readPageProof: async () => null,
    readBrowserPageLogs: async () => null,
    getBrowserAgentState: async () => null,
    openEmbeddedBrowserPreview: async (url: string, _box: unknown, slot: string) => void calls.push(`open ${slot} ${url}`),
    closeEmbeddedBrowserPreview: async (slot: string) => void calls.push(`close ${slot}`),
    bindBrowserAgent: async (slot: string, reader: unknown, _name?: string, aside = false) => void calls.push(`${reader ? (aside ? "aside" : "bind") : "unbind"} ${slot}`),
    pauseBrowserAgent: async (slot: string, paused: boolean) => void calls.push(`${paused ? "pause" : "resume"} ${slot}`),
    answerBrowserAgentView: async (_id: string, view: never) => void answers.push(view),
    answerBrowserAgent: async (id: string, answer: string) => void calls.push(`${answer} ${id}`),
  };
});
vi.mock("@/lib/tauri/browser-agent-steps", () => ({ listenAgentSteps: async () => () => {}, readAgentSteps: async () => [], readAgentStepPicture: async () => null }));
vi.mock("@/modules/browser/store/useNoteDictation", () => ({ useNoteDictation: () => () => {} }));
vi.mock("@/lib/tauri-api", () => ({ openExternalLink: vi.fn(), openPathReference: vi.fn() }));

import { ChatStage } from "../ChatStage";
import { AgentTabLine } from "@/modules/browser/ui/PreviewTabs";
import { agentPage, navigateTab, newTab, openAddress, resetPreviewTabsForTest, revealTab, tabsOf } from "@/modules/browser/store/preview-tabs-store";
import { resetAgentTabsForTest, useChatAgentTab } from "@/modules/browser/store/agent-tabs";

const label = (slot: string) => `lotus-browser-embed-main--${slot}`;
const flush = () => act(async () => {
  for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0));
});
const say = async (name: string, ...args: unknown[]) => {
  await act(async () => on.get(name)?.forEach((fn) => fn(...(args as never[]))));
  await flush();
};
const back = vi.fn();
function Chat({ working = true }: { working?: boolean }) {
  const state = useChatAgentTab("c1", working, tabsOf("c1").on === "c1-agent");
  return (
    <div className="chat-changes">
      <div className="chat-drawer-slot" data-testid="head" />
      <ChatStage threadId="c1" agentName="Mio" detected={null} working={working} onNotes={() => {}} onShown={() => {}} onHandedBack={back} />
      <AgentTabLine chat="c1" agent="Mio" state={state} staged onShow={() => revealTab("c1-agent")} />
    </div>
  );
}
const tabs = () => screen.queryAllByRole("tab").map((tab) => tab.textContent);

beforeEach(() => {
  on.clear();
  calls.length = 0;
  back.mockClear();
  resetPreviewTabsForTest();
  resetAgentTabsForTest();
  answers.length = 0;
  Element.prototype.scrollIntoView = () => {};
});

describe("tabs in the Preview", () => {
  it("has no row for one page", async () => {
    openAddress("c1", "http://localhost:5173/pricing");
    render(<Chat />);
    await flush();
    expect(tabs()).toEqual([]);
    expect(screen.getByRole("button", { name: "New tab" })).toBeTruthy();
    // The address then sits in the Workbench's header, on the tabs' row.
    expect(screen.getByTestId("head").contains(screen.getByLabelText("Address"))).toBe(true);
  });

  it("keeps the human's page on screen while the agent opens its own", async () => {
    openAddress("c1", "http://localhost:5173/pricing");
    render(<Chat />);
    await flush();
    expect(calls).toContain("aside c1-agent");
    await act(async () => agentPage("c1-agent", "http://localhost:5173/checkout"));
    await say("PreviewTitle", label("c1-agent"), "Checkout");
    expect(tabs()).toEqual(["Ppricing", "CheckoutMio"]);
    expect(screen.getByTestId("head").querySelector('[role="tablist"]')).toBeTruthy();
    expect(tabsOf("c1").on).toBe("c1");
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    // The line in the chat shows it.
    fireEvent.click(screen.getByText(/working/));
    await flush();
    expect(tabsOf("c1").on).toBe("c1-agent");
    expect(calls.slice(calls.lastIndexOf("unbind c1-agent"))).toEqual(expect.arrayContaining(["bind c1-agent"]));
  });

  it("says that the agent needs the human, and lets them take the page and give it back", async () => {
    openAddress("c1", "http://localhost:5173/pricing");
    const view = render(<Chat />);
    await flush();
    await act(async () => agentPage("c1-agent", "http://localhost:5173/sign-in"));
    await say("AgentAsk", { id: "q1", label: label("c1-agent"), kind: "sensitive", sensitive: "password", what: "type in the Password field", why: "", site: null, agent: "Mio" });
    expect(tabs()[1]).toBe("sign-inNeeds you");
    fireEvent.click(screen.getAllByRole("tab")[1]);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await flush();
    expect(calls.slice(-2)).toEqual(["pause c1-agent", "deny q1"]);
    view.rerender(<Chat working={false} />);
    await flush();
    expect(screen.getByText(/with you/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hand back to Mio" }));
    await flush();
    expect(calls).toContain("resume c1-agent");
    expect(back).toHaveBeenCalledOnce();
  });

  it("opens, walks and closes tabs", async () => {
    openAddress("c1", "http://localhost:5173/pricing");
    render(<Chat />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    await flush();
    expect(tabs()).toEqual(["Ppricing", "NNew tab"]);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Address");
    fireEvent.keyDown(screen.getAllByRole("tab")[1], { key: "ArrowRight" });
    await flush();
    expect(tabsOf("c1").on).toBe("c1");
    expect(document.activeElement).toBe(screen.getAllByRole("tab")[0]);
    fireEvent.click(screen.getByRole("button", { name: "Close pricing" }));
    await flush();
    expect(calls).toContain("close c1");
    expect(tabs()).toEqual([]);
    expect(tabsOf("c1").on).toBe("c1-t2");
  });

  // `lotus_browser_tabs`: Rust asks, the tabs answer (browser_agent_nav/tabs.rs).
  const agentAsks = async (action: string, more: object = {}) => {
    await say("AgentTabs", { id: "r1", chat: "c1", workspace: null, paneId: null, agent: "Mio", action, slots: [], show: true, ...more });
    return answers.at(-1)!;
  };

  it("lets an agent open a tab for the human, and show another", async () => {
    openAddress("c1", "http://localhost:5173/pricing");
    render(<Chat />);
    await flush();
    const made = await agentAsks("new");
    expect(made.slot).toBe("c1-t2");
    expect(tabsOf("c1").on).toBe("c1-t2");
    expect(made.tabs.map((tab) => [tab.slot, tab.owner, tab.onScreen])).toEqual([["c1", "human", false], ["c1-t2", "human", true]]);
    await agentAsks("select", { slots: ["c1"] });
    expect(tabsOf("c1").on).toBe("c1");
    await agentAsks("new", { show: false });
    expect(tabsOf("c1").on).toBe("c1");
    expect((await agentAsks("select", { slots: ["nobody"] })).slot).toBeNull();
  });

  it("gives back the tabs an agent closed, and forgets them when the human goes on", async () => {
    openAddress("c1", "http://localhost:5173/pricing");
    render(<Chat />);
    await flush();
    await agentAsks("new");
    await act(async () => navigateTab("c1-t2", "http://localhost:5173/checkout"));
    const done = await agentAsks("close", { slots: ["c1", "c1-t2"] });
    expect(done.closed).toBe(2);
    expect(calls).toEqual(expect.arrayContaining(["close c1", "close c1-t2"]));
    expect(screen.getByRole("status").textContent).toBe("Mio closed 2 tabsUndo");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await flush();
    expect(tabsOf("c1")).toMatchObject({ on: "c1-t2", tabs: [{ slot: "c1", url: "http://localhost:5173/pricing" }, { slot: "c1-t2", url: "http://localhost:5173/checkout" }] });
    expect(screen.queryByRole("status")).toBeNull();
    await agentAsks("close", { slots: ["c1-t2"] });
    fireEvent.click(screen.getByRole("button", { name: "New tab" }));
    await flush();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("has its tabs again after Lotus starts", async () => {
    openAddress("c1", "http://localhost:5173/pricing");
    const view = render(<Chat />);
    await flush();
    await act(async () => newTab("c1"));
    await act(async () => navigateTab(tabsOf("c1").on, "http://localhost:5173/checkout"));
    window.dispatchEvent(new Event("pagehide"));
    const kept = localStorage.getItem("lotus-browser-tabs-v1")!;
    view.unmount();
    resetPreviewTabsForTest();
    localStorage.setItem("lotus-browser-tabs-v1", kept);
    calls.length = 0;
    render(<Chat />);
    await flush();
    expect(tabs()).toEqual(["Ppricing", "Ccheckout"]);
    // Only the one on screen loads; the other sleeps.
    expect(calls.filter((call) => call.startsWith("open"))).toEqual(["open c1-t2 http://localhost:5173/checkout"]);
    expect(document.querySelectorAll("[data-asleep]")).toHaveLength(1);
  });
});
