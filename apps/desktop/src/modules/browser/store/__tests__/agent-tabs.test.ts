import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ ask: null as null | ((request: unknown) => void), answers: [] as Record<string, unknown>[] }));
vi.mock("../../native/page-events", async (original) => ({
  ...(await original<typeof import("../../native/page-events")>()),
  onPageEvent: (name: string, _slot: string | null, fn: (request: unknown) => void) => {
    if (name === "agentTabs") h.ask = fn;
    return () => {};
  },
}));
vi.mock("@/lib/tauri/browser-preview", async (original) => ({
  ...(await original<typeof import("@/lib/tauri/browser-preview")>()),
  answerBrowserAgentView: async (_id: string, answer: Record<string, unknown>) => void h.answers.push(answer),
}));

import { canvasSlot } from "../../domain/page-id";
import { resetAgentTabsForTest, useAgentBrowsers } from "../agent-tabs";
import { openAddress, resetPreviewTabsForTest } from "../preview-tabs-store";

const ask = (action: string) => {
  h.ask?.({ id: "1", action, chat: null, workspace: null, terminal: "t1", paneId: null, agent: "Mio", slots: [], show: false });
  return h.answers.at(-1)!;
};
const slots = (answer: Record<string, unknown>) => (answer.tabs as { slot: string; owner: string }[]).map((tab) => [tab.slot, tab.owner]);

beforeEach(() => {
  h.answers.length = 0;
  resetPreviewTabsForTest();
  resetAgentTabsForTest();
});

describe("the agent in a Canvas terminal", () => {
  it("gets a tab of its own, beside the human's", () => {
    const find = vi.fn(() => [canvasSlot("t1")]);
    renderHook(() => useAgentBrowsers("terminal", find));
    openAddress(canvasSlot("t1"), "http://localhost:3000/");
    const own = ask("own");
    expect(find).toHaveBeenCalledWith("t1", null, true);
    expect(own.slot).toBe("canvas-t1-agent");
    expect(slots(own)).toEqual([["canvas-t1", "human"], ["canvas-t1-agent", "you"]]);
  });

  it("goes on in its open browser while another board is on screen, and hears why it cannot open one", () => {
    renderHook(() => useAgentBrowsers("terminal", () => []));
    expect(ask("own").error).toMatch(/Canvas is not on screen/);
    openAddress(canvasSlot("t1"), "http://localhost:3000/");
    expect(ask("own").slot).toBe("canvas-t1-agent");
  });
});
