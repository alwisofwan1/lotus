import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";

import { HookPermissions, buildPrompt } from "../../../adapters/mobile/hooks/permission-hold.js";
import type { RouteHandler } from "../../router.js";
import {
  answerPermissionHandler,
  heldPermissionFirst,
  hookPermissionHandler,
  type HoldDeps,
} from "../hook-permission.js";

interface Reply {
  status: number;
  body: string;
}

function call(
  handler: RouteHandler,
  opts: { body?: unknown; headers?: Record<string, string>; params?: Record<string, string> } = {},
): { reply: Promise<Reply>; drop: () => void } {
  const req = new EventEmitter() as IncomingMessage;
  req.headers = opts.headers ?? {};
  const res = new EventEmitter() as EventEmitter & { writableEnded: boolean };
  res.writableEnded = false;
  const reply = new Promise<Reply>((resolve) => {
    let status = 0;
    Object.assign(res, {
      writeHead(code: number) { status = code; return res; },
      end(chunk?: string) {
        res.writableEnded = true;
        resolve({ status, body: chunk ?? "" });
      },
    });
  });
  void handler(req, res as unknown as ServerResponse, opts.params ?? {});
  setImmediate(() => {
    if (opts.body !== undefined) req.emit("data", JSON.stringify(opts.body));
    req.emit("end");
  });
  return { reply, drop: () => res.emit("close") };
}

const payload = { session_id: "s-1", tool_name: "Bash", tool_input: { command: "rm -f x" } };
const paneHeaders = { "x-lotus-pane-id": "pane-1" };

function deps(over: Partial<HoldDeps> = {}): HoldDeps & { turns: string[] } {
  const turns: string[] = [];
  return {
    turns,
    isLivePane: (paneId) => paneId === "pane-1",
    sessionOf: () => "s-1",
    recordTurn: (paneId, status) => { turns.push(`${paneId}:${status}`); },
    waitMs: 10_000,
    ...over,
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("hookPermissionHandler", () => {
  it("holds the request, marks the pane waiting, and returns the decision when answered", async () => {
    const store = new HookPermissions();
    const d = deps();
    const { reply } = call(hookPermissionHandler(store, d), { body: payload, headers: paneHeaders });
    await tick();

    expect(store.promptOf("pane-1")?.question).toBe("Bash rm -f x");
    expect(d.turns).toEqual(["pane-1:needs-input"]);
    store.answer("pane-1", "1");

    const r = await reply;
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    });
  });

  it("closes the card and marks the pane running when the hook goes away", async () => {
    const store = new HookPermissions();
    const d = deps();
    const { drop } = call(hookPermissionHandler(store, d), { body: payload, headers: paneHeaders });
    await tick();
    drop();
    await tick();
    expect(store.isPending("pane-1")).toBe(false);
    expect(d.turns).toEqual(["pane-1:needs-input", "pane-1:running"]);
  });

  it("answers no decision once the wait runs out", async () => {
    const store = new HookPermissions();
    const { reply } = call(hookPermissionHandler(store, deps({ waitMs: 5 })), { body: payload, headers: paneHeaders });
    expect(await reply).toEqual({ status: 200, body: "" });
    expect(store.isPending("pane-1")).toBe(false);
  });

  it.each([
    ["no pane header", payload, {}, {}],
    ["a pane this host does not run", payload, { "x-lotus-pane-id": "pane-9" }, {}],
    ["a question the card cannot carry", { ...payload, tool_name: "AskUserQuestion" }, paneHeaders, {}],
    ["another session in the pane (a nested claude)", payload, paneHeaders, { sessionOf: () => "s-other" }],
    ["a body that is not a request", { nope: true }, paneHeaders, {}],
  ])("answers no decision at once for %s", async (_name, body, headers, over) => {
    const store = new HookPermissions();
    const { reply } = call(hookPermissionHandler(store, deps(over as Partial<HoldDeps>)), { body, headers });
    expect(await reply).toEqual({ status: 200, body: "" });
    expect(store.isPending("pane-1")).toBe(false);
  });

  it("holds a single-choice question and answers it with the picked label", async () => {
    const store = new HookPermissions();
    const questions = [{ question: "Which color?", header: "Color", options: [{ label: "Red" }, { label: "Green" }] }];
    const body = { ...payload, tool_name: "AskUserQuestion", tool_input: { questions } };
    const { reply } = call(hookPermissionHandler(store, deps()), { body, headers: paneHeaders });
    await tick();
    expect(store.promptOf("pane-1")).toMatchObject({ question: "Which color?", ask: "question" });
    store.answer("pane-1", "1");
    const out = JSON.parse((await reply).body) as { hookSpecificOutput: { decision: Record<string, unknown> } };
    expect(out.hookSpecificOutput.decision).toEqual({ behavior: "allow", updatedInput: { questions, answers: { "Which color?": "Red" } } });
  });

  it("holds for a pane whose session it has not heard yet", async () => {
    const store = new HookPermissions();
    call(hookPermissionHandler(store, deps({ sessionOf: () => undefined })), { body: payload, headers: paneHeaders });
    await tick();
    expect(store.isPending("pane-1")).toBe(true);
  });
});

describe("answerPermissionHandler", () => {
  const held = () => {
    const store = new HookPermissions();
    void store.open("pane-1", buildPrompt({ toolName: "Bash", toolInput: { command: "ls" }, suggestions: [] }), []).promise;
    return store;
  };

  it("answers the held card and tells the caller", async () => {
    const store = held();
    const onAnswered = vi.fn();
    const r = await call(answerPermissionHandler(store, onAnswered), { body: { key: "1" }, params: { paneId: "pane-1" } }).reply;
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ ok: true, paneId: "pane-1" });
    expect(onAnswered).toHaveBeenCalledWith("pane-1");
  });

  it("is 409 with nothing held, so the phone falls back to typing the digit", async () => {
    const r = await call(answerPermissionHandler(new HookPermissions()), { body: { key: "1" }, params: { paneId: "pane-1" } }).reply;
    expect(r.status).toBe(409);
  });

  it("is 400 for a key the card never printed, or no key", async () => {
    const store = held();
    expect((await call(answerPermissionHandler(store), { body: { key: "9" }, params: { paneId: "pane-1" } }).reply).status).toBe(400);
    expect((await call(answerPermissionHandler(store), { body: {}, params: { paneId: "pane-1" } }).reply).status).toBe(400);
    expect(store.isPending("pane-1")).toBe(true);
  });
});

describe("heldPermissionFirst", () => {
  it("serves the held card instead of reading the screen", async () => {
    const store = new HookPermissions();
    void store.open("pane-1", buildPrompt({ toolName: "Bash", toolInput: { command: "ls" }, suggestions: [] }), []).promise;
    const screen = vi.fn<RouteHandler>();
    const r = await call(heldPermissionFirst(store, screen), { params: { paneId: "pane-1" } }).reply;

    expect(screen).not.toHaveBeenCalled();
    expect(JSON.parse(r.body)).toMatchObject({ paneId: "pane-1", hostSupports: true, awaiting: true, prompt: { question: "Bash ls" } });
    expect(JSON.parse(r.body).readback).toEqual(expect.any(String));
  });

  it("falls through to the screen read when nothing is held", async () => {
    const screen = vi.fn<RouteHandler>((_req, res) => { res.writeHead(200); res.end("screen"); });
    const r = await call(heldPermissionFirst(new HookPermissions(), screen), { params: { paneId: "pane-1" } }).reply;
    expect(r.body).toBe("screen");
  });
});
