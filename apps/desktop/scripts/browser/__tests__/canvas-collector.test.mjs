// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, "..", "canvas-collector.js"), "utf8");

// A mutable fetch impl so tests can drive success/failure through the collector's wrap.
let fetchImpl = async () => ({ status: 200, ok: true });

function loadCollector() {
  // eslint-disable-next-line no-eval
  (0, eval)(source);
  return globalThis.__lotusCollector;
}

/** Drain only entries newer than `since` so each test asserts its own delta. */
function drainSince(since, opts = {}) {
  return globalThis.__lotusCollector.drain("req", { since, ...opts });
}

describe("canvas-collector", () => {
  beforeAll(() => {
    globalThis.fetch = (...args) => fetchImpl(...args);
    loadCollector();
  });

  it("captures console output with level and text", () => {
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    console.warn("heads up", 42);
    const { entries } = drainSince(before, { kinds: ["console"] });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "console", level: "warn", text: "heads up 42" });
  });

  it("redacts secrets in console text", () => {
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    console.log("token=abcdef123456 done");
    const { entries } = drainSince(before, { kinds: ["console"] });
    expect(entries[0].text).toContain("[REDACTED]");
    expect(entries[0].text).not.toContain("abcdef123456");
  });

  it("captures an uncaught window error", () => {
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    const event = new Event("error");
    event.message = "boom";
    event.error = new Error("boom");
    window.dispatchEvent(event);
    const { entries } = drainSince(before, { kinds: ["error"] });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "error", message: "boom" });
  });

  it("captures fetch success and failure with status/ok", async () => {
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    fetchImpl = async () => ({ status: 200, ok: true });
    await globalThis.fetch("/api/ok", { method: "GET" });
    fetchImpl = async () => {
      throw new Error("network down");
    };
    await globalThis.fetch("/api/bad", { method: "POST" }).catch(() => {});
    const { entries } = drainSince(before, { kinds: ["network"] });
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ method: "GET", url: "/api/ok", status: 200, ok: true });
    expect(entries[1]).toMatchObject({ method: "POST", url: "/api/bad", status: 0, ok: false });
    expect(entries[1].errorText).toContain("network down");
  });

  it("does not record Lotus's own IPC calls: they are not the page's traffic", async () => {
    // Every read of the logs answers over Tauri IPC (ipc:// on macOS, http://ipc.localhost on
    // Windows); recorded, they pushed the page's own entries out of the last 200 within minutes.
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    fetchImpl = async () => ({ status: 200, ok: true });
    await globalThis.fetch("ipc://localhost/emit_canvas_browser_tool_result", { method: "POST" });
    await globalThis.fetch("http://ipc.localhost/emit_canvas_browser_tool_result", { method: "POST" });
    await globalThis.fetch("/api/orders", { method: "GET" });
    const { entries } = drainSince(before, { kinds: ["network"] });
    expect(entries.map((e) => e.url)).toEqual(["/api/orders"]);
  });

  it("does not record a Tauri plugin refusing the page: Lotus's script asked, not the page", () => {
    // The notification plugin's init script runs in every webview and is refused in the browser.
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    const refused = new Event("unhandledrejection");
    refused.reason = 'notification.is_permission_granted not allowed on window "main", webview "lotus-browser-embed-main--x", URL: http://localhost:8765/\n\nallowed on: [windows: "main", URL: local]\n\nreferenced by: capability: default, permission: allow-is-permission-granted';
    window.dispatchEvent(refused);
    const real = new Event("unhandledrejection");
    real.reason = new Error("orders failed");
    window.dispatchEvent(real);
    const { entries } = drainSince(before, { kinds: ["error"] });
    expect(entries.map((e) => e.message)).toEqual(["Unhandled rejection: orders failed"]);
  });

  it("filters by kind and reports counts", () => {
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    console.error("bad thing");
    console.log("info thing");
    const errorsOnly = drainSince(before, { kinds: ["error", "console"] });
    // both console entries are kind:"console"; the error() is level:"error" not kind:"error"
    expect(errorsOnly.counts.console).toBe(2);
  });

  it("supports `since` paging (non-consuming)", () => {
    const first = globalThis.__lotusCollector.drain("a");
    console.log("newer line");
    const second = globalThis.__lotusCollector.drain("b", { since: first.maxSeq });
    expect(second.entries.every((e) => e.seq > first.maxSeq)).toBe(true);
    expect(second.entries.some((e) => e.text === "newer line")).toBe(true);
  });

  it("is idempotent — re-injecting does not double-wrap console", () => {
    loadCollector(); // second inject is a no-op
    const before = globalThis.__lotusCollector.drain("b").maxSeq;
    console.log("once");
    const { entries } = drainSince(before, { kinds: ["console"] });
    expect(entries).toHaveLength(1);
  });

  it("keeps the last selection after the page loses it, until the human clicks in the page", async () => {
    const p = document.createElement("p");
    p.textContent = "ready";
    document.body.append(p);
    getSelection().selectAllChildren(p);
    document.dispatchEvent(new Event("selectionchange"));
    expect(globalThis.__lotusCollector.selection()).toBe("ready");
    // Focus moved to Lotus: WebKit drops the selection, the human did not.
    getSelection().removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));
    expect(globalThis.__lotusCollector.selection()).toBe("ready");
    // A page script's or an agent's click is not the human's: still kept.
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(globalThis.__lotusCollector.selection()).toBe("ready");
  });
});
