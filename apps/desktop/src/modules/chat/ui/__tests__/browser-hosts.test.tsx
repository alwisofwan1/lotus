import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// What every place with a Lotus Browser promises, run for Chat and for Code
// (plans/browser-unify/ONE-COMPONENT-PLAN.md).

const h = vi.hoisted(() => ({ on: new Map<string, ((event: never) => void)[]>(), opened: [] as string[], closed: [] as string[], shown: [] as string[] }));
vi.mock("@/lib/tauri/browser-preview", async (original) => {
  const real = await original<Record<string, unknown>>();
  const listen = (name: string) => async (fn: (event: never) => void) => {
    h.on.set(name, [...(h.on.get(name) ?? []), fn]);
    return () => h.on.set(name, (h.on.get(name) ?? []).filter((it) => it !== fn));
  };
  const quiet = Object.entries(real).map(([name, value]) => [name, name.startsWith("listen") ? listen(name) : typeof value === "function" ? async () => null : value]);
  return {
    ...Object.fromEntries(quiet),
    browserPreviewSlotSuffix: (slot: string) => `--${slot}`,
    browserPreviewReachable: async () => "ok",
    openBrowserDialogs: async () => [],
    openEmbeddedBrowserPreview: async (url: string, _box: unknown, slot: string) => void h.opened.push(`${slot} ${url}`),
    closeEmbeddedBrowserPreview: async (slot: string) => void h.closed.push(slot),
    setEmbeddedBrowserPreviewVisible: async (slot: string, on: boolean) => void h.shown.push(`${slot} ${on}`),
  };
});
vi.mock("@/lib/tauri/browser-agent-steps", () => ({ listenAgentSteps: async () => () => {}, readAgentSteps: async () => [], readAgentStepPicture: async () => null }));
vi.mock("@/modules/browser/store/useNoteDictation", () => ({ useNoteDictation: () => () => {} }));

import { SurfaceVisible } from "@/lib/surface-visible";
import { ChatStage } from "../ChatStage";
import { BrowserSurface } from "@/modules/browser/ui/BrowserSurface";
import { keepPage, resetPagesForTest, usePageMoved } from "@/modules/browser/store/pages";
import { agentPage, openAddress, resetPreviewTabsForTest, tabsOf } from "@/modules/browser/store/preview-tabs-store";

const flush = () => act(async () => {
  for (let i = 0; i < 8; i++) await new Promise((done) => setTimeout(done, 0));
});
const loaded = async (slot: string, url: string) => {
  await act(async () => h.on.get("listenBrowserPreviewLoad")?.forEach((fn) => fn({ label: `lotus-browser-embed-main--${slot}`, phase: "finished", url, file: null } as never)));
  await flush();
};
const ASKED = "http://localhost:3000/";
const DEEP = "http://localhost:3000/deep/page";
const nothing = () => {};

function Chat({ chat = "c1", active }: { chat?: string; active: boolean }) {
  return <ChatStage threadId={chat} agentName="Mio" agentState={null} detected={null} working={false} active={active} onNotes={nothing} onShown={nothing} onHandedBack={nothing} />;
}
function Code({ active }: { active: boolean }) {
  const [url, setUrl] = useState(ASKED);
  usePageMoved((slot, at) => slot === "code-p1" && setUrl(at));
  return <BrowserSurface slot="code-p1" url={url} detected={null} active={active} onNavigate={setUrl} onNotes={nothing} />;
}

beforeEach(() => {
  cleanup();
  h.on.clear();
  resetPagesForTest();
  resetPreviewTabsForTest();
  h.opened.length = h.closed.length = h.shown.length = 0;
});

describe.each([
  { place: "Chat", slot: "c1", Host: Chat, start: () => openAddress("c1", ASKED) },
  { place: "Code", slot: "code-p1", Host: Code, start: nothing },
])("a browser in $place", ({ slot, Host, start }) => {
  it("comes back where it was after its page was closed to save memory", async () => {
    start();
    const view = render(<Host active />);
    await flush();
    await loaded(slot, DEEP);
    view.rerender(<Host active={false} />);
    await flush();
    act(() => ["x1", "x2", "x3", "x4", "x5"].forEach(keepPage));
    await flush();
    expect(h.closed).toContain(slot);
    view.rerender(<Host active />);
    await flush();
    expect(h.opened.filter((it) => it.startsWith(`${slot} `))).toEqual([`${slot} ${ASKED}`, `${slot} ${DEEP}`]);
  });

  it("goes to the page an agent opened there while it was hidden, without loading it again", async () => {
    start();
    const view = render(<Host active={false} />);
    await flush();
    await act(async () => h.on.get("listenBrowserAgentPage")?.forEach((fn) => fn({ label: "", slot, url: DEEP } as never)));
    view.rerender(<Host active />);
    await flush();
    expect(h.opened).toEqual([]);
    expect(h.shown.at(-1)).toBe(`${slot} true`);
    expect(screen.getByLabelText<HTMLInputElement>("Address").value).toContain("/deep/page");
  });

  it("never loses its page while it is on screen", async () => {
    start();
    render(<Host active />);
    await flush();
    act(() => ["y1", "y2", "y3", "y4", "y5", "y6"].forEach(keepPage));
    expect(h.closed).not.toContain(slot);
  });
});

it("hears each event of the native browsers once, however many browsers are open", async () => {
  render(<><Chat chat="n1" active /><Chat chat="n2" active /><Code active /></>);
  await flush();
  expect(h.on.size).toBeGreaterThan(12);
  expect([...h.on].filter(([, heard]) => heard.length !== 1).map(([name]) => name)).toEqual([]);
});

describe("one chat open in Chat mode and in a Code pane", () => {
  const Both = ({ mode }: { mode: "chat" | "code" }) => (
    <>
      <div data-testid="chat"><SurfaceVisible visible={mode === "chat"}><Chat chat="c2" active /></SurfaceVisible></div>
      <div data-testid="code"><SurfaceVisible visible={mode === "code"}><Chat chat="c2" active /></SurfaceVisible></div>
    </>
  );
  const drawnIn = () => ["chat", "code"].filter((id) => screen.getByTestId(id).querySelector(".chat-stage"));

  it("draws its page only in the place on screen, and keeps it loaded", async () => {
    openAddress("c2", ASKED);
    const view = render(<Both mode="code" />);
    await flush();
    expect(drawnIn()).toEqual(["code"]);
    view.rerender(<Both mode="chat" />);
    await flush();
    expect(drawnIn()).toEqual(["chat"]);
    expect(h.shown.at(-1)).toBe("c2 true");
    view.rerender(<Both mode="code" />);
    await flush();
    expect(drawnIn()).toEqual(["code"]);
    expect(h.shown.at(-1)).toBe("c2 true");
    expect(h.opened).toEqual([`c2 ${ASKED}`]);
  });

  it("shows the agent's own page in the Code pane", async () => {
    render(<Chat chat="c3" active />);
    await flush();
    act(() => agentPage("c3-agent", ASKED));
    await flush();
    expect(tabsOf("c3").on).toBe("c3-agent");
    expect(screen.getByLabelText<HTMLInputElement>("Address").value).toContain("localhost:3000");
  });
});
