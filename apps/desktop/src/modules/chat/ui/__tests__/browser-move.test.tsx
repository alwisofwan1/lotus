import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// A page goes from Chat to Code and back, and is not loaded again (mockups/browser-move-page.html, A).

const h = vi.hoisted(() => ({ opened: [] as string[], closed: [] as string[], shown: [] as string[], bound: [] as string[] }));
vi.mock("@/lib/tauri/browser-preview", async (original) => {
  const real = await original<Record<string, unknown>>();
  const quiet = Object.entries(real).map(([name, value]) => [name, name.startsWith("listen") ? async () => () => {} : typeof value === "function" ? async () => null : value]);
  return {
    ...Object.fromEntries(quiet),
    browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
    browserPreviewReachable: async () => "ok",
    openBrowserDialogs: async () => [],
    listBrowserPages: async () => [],
    bindBrowserAgent: async (slot: string, reader: { kind: string; id: string } | null, _name?: string, _aside?: boolean, page?: { place: string; id: string } | null) =>
      void h.bound.push(`${slot} ${reader ? `${reader.kind}:${reader.id}` : "none"} ${page ? `${page.place}:${page.id}` : "-"}`),
    openEmbeddedBrowserPreview: async (url: string, _box: unknown, slot: string) => void h.opened.push(`${slot} ${url}`),
    closeEmbeddedBrowserPreview: async (slot: string) => void h.closed.push(slot),
    setEmbeddedBrowserPreviewVisible: async (slot: string, on: boolean) => (h.shown.push(`${slot} ${on}`), true),
  };
});
vi.mock("@/lib/tauri/browser-agent-steps", () => ({ listenAgentSteps: async () => () => {}, readAgentSteps: async () => [], readAgentStepPicture: async () => null }));
vi.mock("@/modules/browser/store/useNoteDictation", () => ({ useNoteDictation: () => () => {} }));

import { ChatStage } from "../ChatStage";
import { CodeBrowserStage } from "@/modules/workspace-shell/components/CodeBrowserStage";
import type { BrowserCellData } from "@/modules/codespace/components/types";
import { chatOfSlot, codeSlot } from "@/modules/browser/domain/page-id";
import { useMoveHost } from "@/modules/browser/store/move-hosts";
import { agentTab, closeBrowser, newTab, openAddress, resetPreviewTabsForTest, revealTab, selectTab, tabsOf } from "@/modules/browser/store/preview-tabs-store";

const FORM = "http://localhost:3000/form";
const OTHER = "http://localhost:3000/other";
const nothing = () => {};
const flush = () => act(async () => {
  for (let i = 0; i < 8; i++) await new Promise((done) => setTimeout(done, 0));
});

// Names are kept for as long as the app runs, so each test has its own chat and pane.
let n = 0;
let chat = "";
let pane = "";
const went: string[] = [];
const left: string[] = [];
const urls: string[] = [];

function App({ mode }: { mode: "chat" | "code" }) {
  useMoveHost("chat", { next: () => "Fix the form", make: () => chat, owner: (id) => id, show: (id) => void went.push(`chat ${id}`) });
  useMoveHost("code", { next: () => "acme-web", make: () => pane, owner: (id) => id, show: (id) => void went.push(`code ${id}`), left: (id) => void left.push(id) });
  const cell: BrowserCellData = { id: pane, type: "browser", cwd: "/repo", url: "", zoom: 1, loading: false };
  return (
    <>
      <div data-testid="chat">
        <ChatStage threadId={chat} agentName="Mio" detected={null} working={false} active={mode === "chat"} onNotes={nothing} onShown={nothing} onHandedBack={nothing} />
      </div>
      <div data-testid="code">
        <CodeBrowserStage cell={cell} workspaceId="w1" head={null} active={mode === "code"} shortcut={false} working={false} onUrlChange={(url) => void urls.push(url)} onNotes={nothing} onHandedBack={nothing} />
      </div>
    </>
  );
}
const press = async (where: "chat" | "code", name: RegExp | string) => {
  fireEvent.click(within(screen.getByTestId(where)).getByRole("button", { name }));
  await flush();
};
const move = async (where: "chat" | "code") => {
  await press(where, /^(More|View)/);
  await press(where, /^Move to/);
};

beforeEach(() => {
  cleanup();
  resetPreviewTabsForTest();
  chat = `mc${++n}`;
  pane = `mp${n}`;
  for (const list of [h.opened, h.closed, h.shown, h.bound, went, left, urls]) list.length = 0;
});

describe("moving a page", () => {
  it("shows the same page in Code, and back in Chat, without loading or closing it", async () => {
    openAddress(chat, FORM);
    const view = render(<App mode="chat" />);
    await flush();
    await move("chat");
    view.rerender(<App mode="code" />);
    await flush();
    expect(went).toEqual([`code ${pane}`]);
    expect(tabsOf(`code-${pane}`)).toMatchObject({ on: chat, tabs: [{ slot: chat, url: FORM }] });
    expect(h.shown.filter((it) => it.startsWith(`${chat} `)).at(-1)).toBe(`${chat} true`);
    // Its old place has an empty tab with another name.
    expect(tabsOf(chat).tabs).toEqual([{ slot: `${chat}-t2`, url: null }]);

    expect(screen.getByTestId("code")).toHaveTextContent("Moved from Chat");
    await press("code", "Move back");
    view.rerender(<App mode="chat" />);
    await flush();
    expect(went.at(-1)).toBe(`chat ${chat}`);
    expect(left).toEqual([pane]);
    expect(tabsOf(chat)).toMatchObject({ on: chat, tabs: [{ slot: chat, url: FORM }] });
    expect(h.shown.filter((it) => it.startsWith(`${chat} `)).at(-1)).toBe(`${chat} true`);
    expect(screen.queryByText("Move back")).toBeNull();
    expect(h.opened).toEqual([`${chat} ${FORM}`]);
    expect(h.closed).toEqual([]);
  });

  it("takes the page from the chat's agent before Code's agents get it", async () => {
    openAddress(chat, FORM);
    render(<App mode="chat" />);
    await flush();
    h.bound.length = 0;
    await move("chat");
    const mine = h.bound.filter((it) => it.startsWith(`${chat} `));
    expect(mine[0]).toBe(`${chat} none code:${pane}`);
    expect(mine.at(-1)).toBe(`${chat} workspace:w1 code:${pane}`);
    // What agents do there no longer counts as the chat's.
    expect(chatOfSlot(chat)).not.toBe(chat);
  });

  it("goes from Code to Chat beside the pages there, and the pane does not open it again", async () => {
    openAddress(chat, OTHER);
    openAddress(codeSlot(pane), FORM);
    const view = render(<App mode="code" />);
    await flush();
    await move("code");
    view.rerender(<App mode="chat" />);
    await flush();
    expect(tabsOf(chat)).toMatchObject({ on: `code-${pane}`, tabs: [{ url: OTHER }, { url: FORM }] });
    expect(urls.at(-1)).toBe("");
    // The pane closes: a page that left it stays.
    act(() => closeBrowser(`code-${pane}`));
    expect(h.closed).not.toContain(`code-${pane}`);
    // And there is no way back any more.
    expect(screen.queryByText("Move back")).toBeNull();
  });

  it("forgets the way back once the human goes on with another tab", async () => {
    openAddress(codeSlot(pane), OTHER);
    openAddress(chat, FORM);
    render(<App mode="chat" />);
    await flush();
    await move("chat");
    expect(screen.getByText("Move back")).toBeInTheDocument();
    act(() => selectTab(`code-${pane}`));
    expect(screen.queryByText("Move back")).toBeNull();
  });

  it("offers nothing for an empty page, nor for an agent's own", async () => {
    openAddress(chat, FORM);
    render(<App mode="chat" />);
    await flush();
    act(() => revealTab(agentTab(chat, null), FORM));
    await flush();
    await press("chat", /^(More|View)/);
    expect(screen.queryByRole("button", { name: "Move to Code" })).toBeNull();
    act(() => newTab(chat));
    expect(screen.queryByRole("button", { name: "Move to Code" })).toBeNull();
  });

  it("opens an old link of the chat in the chat, though that page lives in Code now", async () => {
    openAddress(chat, FORM);
    render(<App mode="chat" />);
    await flush();
    await move("chat");
    act(() => revealTab(chat, OTHER, chat));
    expect(tabsOf(chat)).toMatchObject({ on: `${chat}-t2`, tabs: [{ url: OTHER }] });
    expect(tabsOf(`code-${pane}`).tabs).toMatchObject([{ slot: chat, url: FORM }]);
  });
});
