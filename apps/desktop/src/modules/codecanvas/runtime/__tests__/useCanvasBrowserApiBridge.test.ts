import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
const { resolve, navigate } = vi.hoisted(() => ({
  resolve: vi.fn(async () => true),
  navigate: vi.fn(async () => {}),
}));

vi.mock("@/lib/tauri/runtime", () => ({ isTauri: () => true, loadTauriCore: async () => ({}) }));
vi.mock("@/lib/tauri-api", () => ({ bridgeResolveMcpRequest: resolve }));
vi.mock("@/lib/tauri/canvas-browser", () => ({ navigateCanvasBrowser: navigate }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((name: string, cb: (event: { payload: unknown }) => void) => {
    listeners.set(name, cb);
    return Promise.resolve(vi.fn());
  }),
}));

import { useCanvasBrowserApiBridge } from "../useCanvasBrowserApiBridge";

const terminal = { id: "term-1", type: "terminal", position: { x: 0, y: 0 }, data: {} };

async function mount(spawnBrowserNode = vi.fn(() => "browser-1")) {
  renderHook(() =>
    useCanvasBrowserApiBridge({ nodes: [terminal], edges: [], spawnBrowserNode, patchNodeData: vi.fn() }),
  );
  await waitFor(() => expect(listeners.has("canvas://browser-navigate")).toBe(true));
  return spawnBrowserNode;
}

beforeEach(() => listeners.clear());
afterEach(() => vi.clearAllMocks());

describe("useCanvasBrowserApiBridge", () => {
  it("answers the agent's open once this Canvas has acted", async () => {
    const spawn = await mount();
    listeners.get("canvas://browser-open")?.({ payload: { terminalId: "term-1", url: "http://localhost:3000/", requestId: "r1" } });
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ requestId: "r1", ok: true, error: undefined }));
    expect(spawn).toHaveBeenCalledWith("term-1", "http://localhost:3000/");
  });

  it("stays silent for a terminal this Canvas does not hold: another window may", async () => {
    await mount();
    listeners.get("canvas://browser-navigate")?.({ payload: { terminalId: "elsewhere", url: "http://localhost:3000/", requestId: "r2" } });
    await new Promise((done) => setTimeout(done, 20));
    expect(resolve).not.toHaveBeenCalled();
  });

  it("says why, when opening fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await mount(vi.fn(() => {
      throw new Error("no room");
    }));
    listeners.get("canvas://browser-open")?.({ payload: { terminalId: "term-1", url: "http://localhost:3000/", requestId: "r3" } });
    await waitFor(() =>
      expect(resolve).toHaveBeenCalledWith({ requestId: "r3", ok: false, error: "The Canvas could not open the browser: no room" }),
    );
  });
});
