import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { warnOnReject } from "../s2s-warn-on-reject";

afterEach(() => vi.restoreAllMocks());

describe("warnOnReject", () => {
  it("turns a rejected voice call into a warning that names the action", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnOnReject(Promise.reject(new Error("ipc closed")), "close");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).toHaveBeenCalledWith("[s2s] close failed:", "ipc closed");
  });

  it("stays quiet when the call succeeds", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnOnReject(Promise.resolve(), "truncate");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("use-s2s-session", () => {
  it("leaves no voice call's rejection unhandled", () => {
    const source = readFileSync(join(__dirname, "../use-s2s-session.ts"), "utf8");
    const calls = [...source.matchAll(/void portRef\.current\.s2s\.\w+\([^;]*\);/g)].map((m) => m[0]);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => !call.includes(".catch("))).toEqual([]);
  });
});
