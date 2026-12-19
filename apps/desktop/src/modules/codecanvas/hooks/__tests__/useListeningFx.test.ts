import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useListeningFx, useListeningFxReset } from "../useListeningFx";

type Listener = (event: { matches: boolean }) => void;

function stubMatchMedia(matches: boolean) {
  const listeners: Listener[] = [];
  const query = {
    matches,
    addEventListener: (_type: string, listener: Listener) => listeners.push(listener),
    removeEventListener: vi.fn(),
  };
  const matchMedia = vi.fn(() => query);
  vi.stubGlobal("matchMedia", matchMedia);
  return { matchMedia, change: (next: boolean) => listeners.forEach((listener) => listener({ matches: next })) };
}

function mountFx() {
  const hook = renderHook(() => useListeningFx());
  const fx = document.createElement("div");
  const row = document.createElement("div");
  hook.result.current.fxRef.current = fx;
  hook.result.current.inputRowRef.current = row;
  return { hook, fx, row };
}

const BANDS = [0.25, 0.64, 0.09];

describe("useListeningFx", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("reads the reduced-motion preference once, not on every frame", () => {
    const { matchMedia } = stubMatchMedia(false);
    const now = vi.spyOn(performance, "now");
    const { hook } = mountFx();

    for (let frame = 0; frame < 10; frame++) {
      now.mockReturnValue(1_000 + frame * 16);
      hook.result.current.onSpectrum(BANDS);
    }

    expect(matchMedia).toHaveBeenCalledTimes(1);
  });

  it("follows a reduced-motion change without asking again", () => {
    const media = stubMatchMedia(false);
    vi.spyOn(performance, "now").mockReturnValue(1_000);
    const { hook, fx } = mountFx();

    act(() => media.change(true));
    hook.result.current.onSpectrum(BANDS);

    expect(fx.style.getPropertyValue("--nl-onset")).toBe("0");
  });

  it("writes the waveform bands at the gradient's ~30 fps, not every frame", () => {
    stubMatchMedia(false);
    const now = vi.spyOn(performance, "now");
    const { hook, row } = mountFx();
    const setProperty = vi.spyOn(row.style, "setProperty");

    // 10 frames at 60 fps (0–144 ms): writes at 0, 48, 96 and 144 ms — 4, not 10.
    for (let frame = 0; frame < 10; frame++) {
      now.mockReturnValue(1_000 + frame * 16);
      hook.result.current.onSpectrum(BANDS);
    }

    const bandWrites = setProperty.mock.calls.filter(([name]) => name === "--voice-band-0").length;
    expect(bandWrites).toBe(4);
    expect(row.style.getPropertyValue("--voice-band-1")).toBe("0.800");
  });

  it("clears every var when capture ends", () => {
    stubMatchMedia(false);
    vi.spyOn(performance, "now").mockReturnValue(1_000);
    const { hook, fx, row } = mountFx();
    hook.result.current.onSpectrum(BANDS);
    expect(fx.style.getPropertyValue("--nl-spectrum")).not.toBe("");

    renderHook(({ recording }) => useListeningFxReset(hook.result.current, recording), { initialProps: { recording: false } });

    expect(fx.style.getPropertyValue("--nl-spectrum")).toBe("");
    expect(fx.style.getPropertyValue("--nl-level")).toBe("");
    expect(row.style.getPropertyValue("--voice-band-0")).toBe("");
  });
});
