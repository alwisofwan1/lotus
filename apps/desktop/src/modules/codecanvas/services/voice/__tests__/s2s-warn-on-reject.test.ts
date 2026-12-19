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
    // The hook and the pieces it was split into: every file that calls the voice port.
    const files = [
      "use-s2s-session.ts",
      "use-s2s-health.ts",
      "s2s-agent-audio.ts",
      "s2s-mic-capture.ts",
      "s2s-response-gate.ts",
    ];
    const source = files.map((file) => readFileSync(join(__dirname, "..", file), "utf8")).join("\n");
    const calls = [...source.matchAll(/void portRef\.current\.s2s\.\w+\([^;]*\);/g)].map((m) => m[0]);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((call) => !call.includes(".catch("))).toEqual([]);
  });
});
