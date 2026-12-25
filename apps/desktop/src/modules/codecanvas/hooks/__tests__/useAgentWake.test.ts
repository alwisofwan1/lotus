import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_WAKE_MAX_MS, useAgentWake } from "../useAgentWake";
import type { LiveAgentLaunchPhase } from "../../services/live-agent-launch";

type Props = { dormant: boolean; phase: LiveAgentLaunchPhase; pty: string };
const start = () => {
  const h = renderHook((p: Props) => useAgentWake(p.dormant, p.phase, p.pty), { initialProps: { dormant: true, phase: "idle", pty: "connecting" } as Props });
  expect(h.result.current.step).toBe("asleep");
  act(() => h.result.current.wake());
  h.rerender({ dormant: false, phase: "awaiting-ready", pty: "connected" });
  expect(h.result.current.step).toBe("waking");
  return h;
};
afterEach(() => vi.useRealTimers());

describe("useAgentWake", () => {
  it.each<[string, LiveAgentLaunchPhase, string]>([
    ["is ready", "ready", "connected"],
    ["failed", "failed", "connected"],
    ["exited", "awaiting-ready", "ended"],
    ["could not start", "idle", "error"],
  ])("shows the terminal once the agent %s", (_name, phase, pty) => {
    const h = start();
    h.rerender({ dormant: false, phase, pty });
    expect(h.result.current.step).toBe("awake");
    act(() => h.result.current.gone());
    expect(h.result.current.step).toBeNull();
  });

  it("never hides a CLI that waits for something else", () => {
    vi.useFakeTimers();
    const h = start();
    act(() => vi.advanceTimersByTime(AGENT_WAKE_MAX_MS));
    expect(h.result.current.step).toBe("awake");
  });

  it("shows nothing for an agent that was never asleep", () => {
    const h = renderHook(() => useAgentWake(false, "awaiting-ready", "connected"));
    expect(h.result.current.step).toBeNull();
  });
});
