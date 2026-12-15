import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useCommandBarLiveVoice } from "../use-command-bar-live-voice";

interface Provider {
  id: string;
  name: string;
  enabled: boolean;
}

const registry = vi.hoisted(() => ({ current: null as null | { activeProvider: string | null; providers: Provider[] } }));
const session = vi.hoisted(() => ({
  lastOpts: undefined as undefined | { providerId: string },
  phase: "idle" as string,
  agentSpeaking: false,
}));
const release = vi.hoisted(() => vi.fn());
const duckMusic = vi.hoisted(() => vi.fn(() => release));

vi.mock("@/modules/voice-core/voice-port-context", () => ({
  useTauriVoicePort: () => ({ s2s: { listProviders: vi.fn() } }),
}));
vi.mock("@/lib/hooks/useS2sProviderRegistry", () => ({
  useS2sProviderRegistry: () => ({ registry: registry.current }),
}));
vi.mock("../../music/music-engine", () => ({ duckMusic }));
vi.mock("../use-s2s-session", () => ({
  useS2sSession: (opts: { providerId: string }) => {
    session.lastOpts = opts;
    return {
      session: { phase: session.phase, turn: 2, error: undefined },
      agentSpeaking: session.agentSpeaking,
      health: {},
      start: vi.fn(),
      stop: vi.fn(),
      interrupt: vi.fn(),
      micMuted: false,
      setMicMuted: vi.fn(),
      ending: false,
      say: vi.fn(),
    };
  },
}));

const grok: Provider = { id: "grok", name: "Grok", enabled: true };
const openai: Provider = { id: "openai", name: "OpenAI", enabled: false };

beforeEach(() => {
  registry.current = { activeProvider: "grok", providers: [grok, openai] };
  session.phase = "idle";
  session.agentSpeaking = false;
});
afterEach(() => vi.clearAllMocks());

describe("useCommandBarLiveVoice", () => {
  it("is available with an active, enabled provider, and names it", () => {
    const { result } = renderHook(() => useCommandBarLiveVoice());
    expect(result.current.available).toBe(true);
    expect(result.current.providerName).toBe("Grok");
    expect(session.lastOpts?.providerId).toBe("grok");
  });

  it("is not available before the registry loads", () => {
    registry.current = null;
    const { result } = renderHook(() => useCommandBarLiveVoice());
    expect(result.current.available).toBe(false);
    expect(result.current.providerName).toBeNull();
    expect(session.lastOpts?.providerId).toBe("");
  });

  it("is not available when the active provider is turned off", () => {
    registry.current = { activeProvider: "openai", providers: [grok, openai] };
    const { result } = renderHook(() => useCommandBarLiveVoice());
    expect(result.current.available).toBe(false);
    expect(result.current.providerName).toBe("OpenAI");
  });

  it.each([
    ["idle", false],
    ["closed", false],
    ["connecting", true],
    ["listening", true],
    ["error", true],
  ])("in phase %s the bar is active: %s", (phase, active) => {
    session.phase = phase;
    const { result } = renderHook(() => useCommandBarLiveVoice());
    expect(result.current.active).toBe(active);
  });

  it("ducks the music while the agent speaks and gives it back when it stops", () => {
    const { rerender } = renderHook(() => useCommandBarLiveVoice());
    expect(duckMusic).not.toHaveBeenCalled();
    session.agentSpeaking = true;
    rerender();
    expect(duckMusic).toHaveBeenCalledTimes(1);
    session.agentSpeaking = false;
    rerender();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("gives the music back when the bar unmounts mid-reply", () => {
    session.agentSpeaking = true;
    const { unmount } = renderHook(() => useCommandBarLiveVoice());
    unmount();
    expect(release).toHaveBeenCalledTimes(1);
  });
});
