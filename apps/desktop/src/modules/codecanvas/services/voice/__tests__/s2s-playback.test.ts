import { beforeEach, describe, expect, it, vi } from "vitest";

// Reply audio is routed AudioContext → MediaStreamAudioDestinationNode → <audio srcObject>. Closing the
// context and pausing the element leaves the destination node's MediaStreamTracks in `live` state, so a
// media track outlives the voice session it belonged to.

const destTrack = vi.hoisted(() => ({ stop: vi.fn(), readyState: "live" }));
const ctxClose = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const createdSources: Array<{ onended: null | (() => void); disconnect: ReturnType<typeof vi.fn> }> = [];

class FakeAudioContext {
  state = "running";
  currentTime = 0;
  destination = {};
  resume() {
    return Promise.resolve();
  }
  createMediaStreamDestination() {
    return { stream: { getTracks: () => [destTrack] } };
  }
  createGain() {
    return {
      gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
  }
  createBuffer(_channels: number, length: number) {
    return { getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    const source = { buffer: null, onended: null as null | (() => void), connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn() };
    createdSources.push(source);
    return source;
  }
  close() {
    return ctxClose();
  }
}

class FakeAudio {
  srcObject: unknown = null;
  autoplay = false;
  muted = false;
  play() {
    return Promise.resolve();
  }
  pause() {}
}

beforeEach(() => {
  destTrack.stop.mockClear();
  createdSources.length = 0;
  ctxClose.mockClear();
  (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
  (globalThis as unknown as { Audio: unknown }).Audio = FakeAudio;
});

describe("createS2sPlayback — dispose", () => {
  it("stops the output stream's tracks so no media track outlives the session", async () => {
    const { createS2sPlayback } = await import("../s2s-playback");
    const playback = createS2sPlayback(24000);

    playback.dispose();

    expect(destTrack.stop).toHaveBeenCalled();
    expect(ctxClose).toHaveBeenCalled();
  });

  it("is idempotent — a second dispose does not re-stop the tracks", async () => {
    const { createS2sPlayback } = await import("../s2s-playback");
    const playback = createS2sPlayback(24000);

    playback.dispose();
    playback.dispose();

    expect(destTrack.stop).toHaveBeenCalledTimes(1);
  });
});

describe("createS2sPlayback — mute", () => {
  it("mutes the <audio> element too, so audio already in its pipeline cannot play after a barge-in", async () => {
    const { createS2sPlayback } = await import("../s2s-playback");
    const audios: FakeAudio[] = [];
    (globalThis as unknown as { Audio: unknown }).Audio = class extends FakeAudio {
      constructor() {
        super();
        audios.push(this);
      }
    };
    const playback = createS2sPlayback(24000);

    playback.setMuted(true);
    expect(audios[0].muted).toBe(true);
    playback.setMuted(false);
    expect(audios[0].muted).toBe(false);
  });
});

describe("createS2sPlayback — finished chunks", () => {
  it("disconnects a chunk's nodes once it has played, so a long reply does not pile them up", async () => {
    const { createS2sPlayback } = await import("../s2s-playback");
    const playback = createS2sPlayback(24000);
    playback.player.enqueue(btoa(String.fromCharCode(...new Array(480).fill(1))));
    expect(createdSources).toHaveLength(1);

    createdSources[0].onended?.();

    expect(createdSources[0].disconnect).toHaveBeenCalled();
  });
});
