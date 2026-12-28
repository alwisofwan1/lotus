import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearKeptAgentsForTests, keptPaneIds } from "../../services/kept-agents";
import { REMOTE_POLL_MS, useKeptAgents } from "../useKeptAgents";

const { remote } = vi.hoisted(() => ({ remote: vi.fn() }));
vi.mock("@/lib/tauri/codecanvas", () => ({ canvasKeptAgents: async () => [], canvasRemoteAgents: remote }));

const agent = { paneId: "canvas:p3:n7", nodeId: "n7", projectId: "p3", name: "Nia", turn: null, atMs: null };

beforeEach(() => { vi.useFakeTimers(); remote.mockReset(); });
afterEach(() => { vi.useRealTimers(); clearKeptAgentsForTests(); });

it("connects once, then keeps asking, also after a machine did not answer", async () => {
  remote.mockResolvedValueOnce([{ machine: "vps", agents: [agent] }]).mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const view = renderHook(() => useKeptAgents(true));
  await vi.advanceTimersByTimeAsync(REMOTE_POLL_MS * 2);
  expect(remote.mock.calls).toEqual([[true], [false], [false]]);
  expect(keptPaneIds()).toEqual([agent.paneId]);
  view.unmount();
  await vi.advanceTimersByTimeAsync(REMOTE_POLL_MS * 2);
  expect(remote).toHaveBeenCalledTimes(3);
});

it("asks nothing when every project is on this machine", async () => {
  renderHook(() => useKeptAgents(false));
  await vi.advanceTimersByTimeAsync(REMOTE_POLL_MS);
  expect(remote).not.toHaveBeenCalled();
});
