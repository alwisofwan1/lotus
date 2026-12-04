import { describe, expect, it } from "vitest";

import { barChip, isDevAddress, problemNote, problemsOf, type PageEntry } from "../page-problems";

const PAGE = "http://localhost:3000/orders";

const typeError: PageEntry = {
  seq: 3,
  ts: 900,
  kind: "error",
  message: "TypeError: Cannot read properties of undefined (reading 'map')",
  stack: "TypeError: Cannot read properties of undefined (reading 'map')\n    at OrdersTable (http://localhost:3000/src/orders-table.tsx:42:18)\n    at renderWithHooks (http://localhost:3000/node_modules/react-dom.js:15486:18)",
};

describe("problemsOf", () => {
  it("lists errors, console errors and failed requests, newest first; a log, a warning and a good request are not problems", () => {
    const entries: PageEntry[] = [
      { seq: 1, ts: 100, kind: "console", level: "log", text: "booted" },
      { seq: 2, ts: 200, kind: "console", level: "warn", text: "deprecated prop" },
      typeError,
      { seq: 4, ts: 1000, kind: "network", method: "GET", url: "http://localhost:3000/api/me", status: 200, ok: true, durationMs: 48 },
      { seq: 5, ts: 1100, kind: "network", method: "GET", url: "http://localhost:3000/api/orders?page=1", status: 500, ok: false, durationMs: 312 },
      { seq: 6, ts: 1200, kind: "console", level: "error", text: "Warning: Each child in a list should have a unique key" },
    ];
    expect(problemsOf(entries, PAGE).map((p) => [p.kind, p.title, p.place])).toEqual([
      ["console", "Warning: Each child in a list should have a unique key", null],
      ["request", "GET /api/orders?page=1", "500"],
      ["error", "TypeError: Cannot read properties of undefined (reading 'map')", "orders-table.tsx:42"],
    ]);
  });

  it("folds the same error into one row with a count and the latest time", () => {
    const again = { ...typeError, seq: 7, ts: 2000 };
    const [only, ...rest] = problemsOf([typeError, again, { ...typeError, seq: 8, ts: 3000 }], PAGE);
    expect(rest).toEqual([]);
    expect(only.count).toBe(3);
    expect(only.lastTs).toBe(3000);
  });

  it("names a request that never got an answer by its error, and keeps another host in full", () => {
    const [failed] = problemsOf([
      { seq: 1, ts: 1, kind: "network", method: "GET", url: "https://cdn.acme.dev/flags.json", status: 0, ok: false, durationMs: 2100, errorText: "Load failed" },
    ], PAGE);
    expect(failed.title).toBe("GET https://cdn.acme.dev/flags.json");
    expect(failed.place).toBe("Load failed");
  });
});

describe("barChip", () => {
  const warn: PageEntry = { seq: 1, ts: 1, kind: "console", level: "warn", text: "deprecated prop" };
  it("shows nothing for a page that only logs", () => {
    expect(barChip([{ seq: 1, ts: 1, kind: "console", level: "log", text: "hi" }], PAGE)).toBeNull();
  });
  it("is quiet amber for warnings alone, counted once each", () => {
    expect(barChip([warn, { ...warn, seq: 2 }, { ...warn, seq: 3, text: "other" }], PAGE)).toEqual({ tone: "warn", count: 2, label: "2 warnings" });
  });
  it("is red and counts problems once a page has any, warnings aside", () => {
    expect(barChip([warn, typeError, { ...typeError, seq: 9 }], PAGE)).toEqual({ tone: "error", count: 1, label: "1 problem" });
  });
});

describe("problemNote", () => {
  it("gives the agent the page, the error, where, the stack, and the requests that failed near it", () => {
    // Ten seconds apart is not "near"; a third of a second is.
    const longAgo: PageEntry = { seq: 1, ts: 10, kind: "network", method: "GET", url: "http://localhost:3000/api/old", status: 404, ok: false, durationMs: 9 };
    const failed: PageEntry = { seq: 4, ts: 19_700, kind: "network", method: "GET", url: "http://localhost:3000/api/orders?page=1", status: 500, ok: false, durationMs: 312 };
    const errors = [{ ...typeError, ts: 19_900 }, { ...typeError, seq: 5, ts: 20_000 }];
    const [problem] = problemsOf(errors, PAGE);
    expect(problemNote(problem, PAGE, [longAgo, failed, ...errors])).toBe(
      [
        "A problem on the page localhost:3000/orders:",
        "Error: TypeError: Cannot read properties of undefined (reading 'map') (2 times)",
        "Where: orders-table.tsx:42",
        "Stack:",
        "    at OrdersTable (http://localhost:3000/src/orders-table.tsx:42:18)",
        "    at renderWithHooks (http://localhost:3000/node_modules/react-dom.js:15486:18)",
        "Requests that failed near it: GET /api/orders?page=1 → 500 (312 ms)",
      ].join("\n"),
    );
  });

  it("names the same failed request near it once, with how many times", () => {
    const fail = (seq: number, ts: number, durationMs: number): PageEntry => ({ seq, ts, kind: "network", method: "GET", url: "http://localhost:3000/api/orders.json", status: 404, ok: false, durationMs });
    const error: PageEntry = { seq: 9, ts: 1000, kind: "console", level: "error", text: "boom" };
    const entries = [fail(1, 900, 11), fail(2, 950, 5), error];
    const [problem] = problemsOf([error], PAGE);
    expect(problemNote(problem, PAGE, entries).split("\n").at(-1)).toBe("Requests that failed near it: GET /api/orders.json → 404 (2 times)");
  });

  it("says what a failed request was, without a stack", () => {
    const [problem] = problemsOf([{ seq: 1, ts: 1, kind: "network", method: "POST", url: "http://localhost:3000/api/pay", status: 0, ok: false, durationMs: 40, errorText: "Load failed" }], PAGE);
    expect(problemNote(problem, PAGE, [])).toBe("A problem on the page localhost:3000/orders:\nRequest: POST /api/pay → no answer: Load failed (40 ms)");
  });
});

describe("isDevAddress", () => {
  it("is true for a page the human builds", () => {
    for (const url of ["http://localhost:3000/orders", "http://127.0.0.1:8765/a", "http://[::1]:5173/", "http://0.0.0.0:8080", "https://app.localhost/", "http://acme-web.local:3000", "http://orbit.test", "http://192.168.1.20:3000", "http://10.0.0.5", "http://172.20.1.1:8000", "file:///tmp/a.html"])
      expect(isDevAddress(url), url).toBe(true);
  });
  it("is false for a public site, an odd scheme or nothing", () => {
    for (const url of ["https://www.youtube.com/watch?v=x", "https://example.com", "http://172.32.0.1", "http://8.8.8.8", "about:blank", "not a url", null, undefined])
      expect(isDevAddress(url), String(url)).toBe(false);
  });
});
