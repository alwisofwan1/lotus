import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Every event of the native browser, by its listener's name.
const on = vi.hoisted(() => new Map<string, ((...args: never[]) => void)[]>());
const calls = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/tauri/browser-preview", () => {
  const listen = (name: string) => async (fn: (...args: never[]) => void) => {
    on.set(name, [...(on.get(name) ?? []), fn]);
    return () => on.set(name, (on.get(name) ?? []).filter((it) => it !== fn));
  };
  const names = ["PreviewFindKey", "Download", "Dialog", "PreviewZoomKey", "PreviewTitle", "PreviewLoad", "ReadGrant", "Reading", "AgentNavigate", "AgentPage", "AgentOpen", "AgentView", "AgentStatus", "AgentAsk", "AgentAskDone", "Design", "PageClosed", "PageMade"];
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
    answerBrowserAgent: async (id: string, answer: string) => void calls.push(`${answer} ${id}`),
  };
});
vi.mock("@/lib/tauri/browser-agent-steps", () => ({ listenAgentSteps: async () => () => {}, readAgentSteps: async () => [], readAgentStepPicture: async () => null }));
vi.mock("@/modules/browser/store/useNoteDictation", () => ({ useNoteDictation: () => () => {} }));
vi.mock("@/lib/tauri-api", () => ({ openExternalLink: vi.fn(), openPathReference: vi.fn() }));

import { ChatStage } from "../ChatStage";
import { AgentTabLine } from "@/modules/browser/ui/PreviewTabs";
import { agentPage, openAddress, resetPreviewTabsForTest, revealTab, tabsOf, useAgentTab } from "@/modules/browser/store/preview-tabs-store";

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
  const state = useAgentTab("c1", working, tabsOf("c1").on === "c1-agent");
  return (
    <div className="chat-changes">
      <div className="chat-drawer-slot" data-testid="head" />
      <ChatStage threadId="c1" agentName="Mio" agentState={state} detected={null} working={working} onNotes={() => {}} onShown={() => {}} onHandedBack={back} />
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
});
