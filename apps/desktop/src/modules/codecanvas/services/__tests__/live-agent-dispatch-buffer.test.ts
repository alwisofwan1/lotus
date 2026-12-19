import { describe, expect, it, vi } from "vitest";
import { createLiveAgentDispatchGate, LIVE_AGENT_DISPATCH_BUFFER_FULL } from "../live-agent-dispatch-buffer";

function deferred() {
  let resolve: () => void = () => {};
  let reject: (err: unknown) => void = () => {};
  const promise = new Promise<void>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

/** A submit whose receipts the test releases one by one. */
function manualSubmit() {
  const submitted: string[] = [];
  const receipts: ReturnType<typeof deferred>[] = [];
  const submit = vi.fn((text: string) => {
    submitted.push(text);
    const receipt = deferred();
    receipts.push(receipt);
    return receipt.promise;
  });
  return { submit, submitted, receipts };
}

const tick = () => new Promise((done) => setTimeout(done, 0));

describe("createLiveAgentDispatchGate", () => {
  it("rejects the newest turn at the startup cap instead of silently evicting an accepted turn", async () => {
    const gate = createLiveAgentDispatchGate({ submit: vi.fn(async () => {}), maxPending: 2 });

    expect(gate.dispatch("first", false)).toBeUndefined();
    expect(gate.dispatch("second", false)).toBeUndefined();
    await expect(gate.dispatch("third", false)).rejects.toThrow(LIVE_AGENT_DISPATCH_BUFFER_FULL);
    expect(gate.pending()).toEqual(["first", "second"]);
  });

  it("submits straight away when ready and nothing waits", async () => {
    const submit = vi.fn(async () => {});
    const gate = createLiveAgentDispatchGate({ submit });

    await gate.dispatch("now", true);

    expect(submit).toHaveBeenCalledWith("now");
    expect(gate.pending()).toEqual([]);
  });

  it("preserves queued messages as separate FIFO turns and waits for each receipt", async () => {
    const { submit, submitted, receipts } = manualSubmit();
    const gate = createLiveAgentDispatchGate({ submit });
    gate.dispatch("first voice turn", false);
    gate.dispatch("second voice turn", false);

    gate.flush();
    expect(submitted).toEqual(["first voice turn"]);
    receipts[0].resolve();
    await tick();
    expect(submitted).toEqual(["first voice turn", "second voice turn"]);
    receipts[1].resolve();
    await tick();
    expect(gate.pending()).toEqual([]);
  });

  it("queues a prompt sent once ready behind the startup prompts still flushing", async () => {
    const { submit, submitted, receipts } = manualSubmit();
    const gate = createLiveAgentDispatchGate({ submit });
    gate.dispatch("startup 1", false);
    gate.dispatch("startup 2", false);
    gate.flush();

    // The agent is ready now, but startup 2 has not been written yet.
    const late = gate.dispatch("late", true);
    expect(late).toBeInstanceOf(Promise);
    expect(submitted).toEqual(["startup 1"]);

    receipts[0].resolve();
    await tick();
    expect(submitted).toEqual(["startup 1", "startup 2"]);
    receipts[1].resolve();
    await tick();
    expect(submitted).toEqual(["startup 1", "startup 2", "late"]);
    receipts[2].resolve();
    await expect(late).resolves.toBeUndefined();
  });

  it("stops at the first failed submit and reports what was never sent", async () => {
    const { submit, submitted, receipts } = manualSubmit();
    const onFlushFailed = vi.fn();
    const gate = createLiveAgentDispatchGate({ submit, onFlushFailed });
    gate.dispatch("ok turn", false);
    gate.dispatch("broken turn", false);
    gate.dispatch("after", false);
    gate.flush();
    const late = gate.dispatch("late", true);
    const lateSettled = late?.catch((err: unknown) => err);

    receipts[0].resolve();
    await tick();
    receipts[1].reject(new Error("native write failed"));
    await tick();

    expect(submitted).toEqual(["ok turn", "broken turn"]);
    expect(onFlushFailed).toHaveBeenCalledWith({ written: ["ok turn"], failed: "broken turn", unsent: ["after", "late"] });
    expect(await lateSettled).toBeInstanceOf(Error);
    expect(gate.pending()).toEqual([]);
  });

  it("submits directly again once a flush has drained", async () => {
    const submit = vi.fn(async (_text: string) => {});
    const gate = createLiveAgentDispatchGate({ submit });
    gate.dispatch("startup", false);
    gate.flush();
    await tick();

    await gate.dispatch("next", true);

    expect(submit.mock.calls.map(([text]) => text)).toEqual(["startup", "next"]);
  });
});
