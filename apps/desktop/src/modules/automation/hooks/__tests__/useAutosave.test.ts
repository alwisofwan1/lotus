import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AUTOSAVE_DELAY_MS, useAutosave } from "../useAutosave";

describe("useAutosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const flush = async () => {
    await act(async () => {
      vi.advanceTimersByTime(AUTOSAVE_DELAY_MS);
      await Promise.resolve();
    });
  };

  it("takes the first value as saved, and saves a change once its pause ends", async () => {
    const save = vi.fn(async () => true);
    const { result, rerender } = renderHook(({ k }) => useAutosave(k, save), { initialProps: { k: "a" } });
    expect(result.current).toBe("idle");
    rerender({ k: "ab" });
    expect(result.current).toBe("pending");
    rerender({ k: "abc" });
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current).toBe("saved");
  });

  it("does not retry a refused value until it changes again", async () => {
    const save = vi.fn(async () => false);
    const { result, rerender } = renderHook(({ k }) => useAutosave(k, save), { initialProps: { k: "a" } });
    rerender({ k: "b" });
    await flush();
    expect(result.current).toBe("error");
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    rerender({ k: "c" });
    await flush();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("saves what is still waiting when it unmounts, and nothing when off", async () => {
    const save = vi.fn(async () => true);
    const { rerender, unmount } = renderHook(({ k }: { k: string | null }) => useAutosave(k, save), { initialProps: { k: "a" as string | null } });
    rerender({ k: "b" });
    unmount();
    expect(save).toHaveBeenCalledTimes(1);

    const off = vi.fn(async () => true);
    const other = renderHook(({ k }: { k: string | null }) => useAutosave(k, off), { initialProps: { k: null as string | null } });
    other.rerender({ k: null });
    await flush();
    expect(off).not.toHaveBeenCalled();
  });
});
