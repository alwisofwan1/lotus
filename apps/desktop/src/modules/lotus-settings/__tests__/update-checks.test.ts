import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const checks = vi.hoisted(() => ({ app: vi.fn(), cli: vi.fn() }));
vi.mock("../services/app-update", () => ({ checkAppUpdateIfStale: checks.app }));
vi.mock("../services/cli-updates", () => ({ checkCliUpdatesIfStale: checks.cli, RECHECK_MS: 6 * 60 * 60 * 1000 }));

import { useUpdateChecks } from "../hooks/useUpdateChecks";

beforeEach(() => { vi.useFakeTimers(); checks.app.mockClear(); checks.cli.mockClear(); });
afterEach(() => vi.useRealTimers());

describe("useUpdateChecks", () => {
  it("checks at start, every hour and on focus, and stops with the app shell", () => {
    const { unmount } = renderHook(() => useUpdateChecks());
    expect([checks.app.mock.calls.length, checks.cli.mock.calls.length]).toEqual([1, 1]);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(checks.app).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event("focus"));
    expect(checks.app).toHaveBeenCalledTimes(3);
    unmount();
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(checks.app).toHaveBeenCalledTimes(3);
  });
});
