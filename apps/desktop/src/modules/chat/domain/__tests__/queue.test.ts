import { describe, expect, it } from "vitest";

import {
  EMPTY_QUEUE,
  clearQueue,
  editMessage,
  enqueue,
  putBack,
  queuePhase,
  release,
  restoredQueue,
  takeHead,
  withoutMessage,
  type QueuedMessage,
  type ThreadQueue,
} from "../queue";
import type { ThreadEvent, ThreadEventEnvelope } from "../thread-event";
import { applyThreadEvents, emptyThreadState } from "../thread-state";

const stateOf = (events: ThreadEvent[]) =>
  applyThreadEvents(
    emptyThreadState("t"),
    events.map((event, i): ThreadEventEnvelope => ({ threadId: "t", seq: i + 1, at: 1000 + i, event })),
  );
const started = (turnId: string, clientRequestId: string): ThreadEvent => ({ type: "turn/started", turnId, input: { text: "x", clientRequestId } });
const ended = (turnId: string, status: "completed" | "interrupted" | "failed"): ThreadEvent => ({ type: "turn/completed", turnId, status, error: null, usage: null });

const a: QueuedMessage = { id: "q-a", text: "also check CI", attachments: [] };
const b: QueuedMessage = { id: "q-b", text: "then write the plan", attachments: [] };
const two: ThreadQueue = enqueue(enqueue(EMPTY_QUEUE, a), b);

describe("queuePhase", () => {
  it("waits while the turn runs", () => {
    expect(queuePhase(two, stateOf([started("u1", "r1")]))).toBe("waiting");
  });

  it("goes out while the turn only waits for its agents", () => {
    const wait = (name: string, status: "running" | "completed"): ThreadEvent =>
      ({ type: status === "running" ? "item/started" : "item/completed", turnId: "u1", item: { id: "w", kind: "tool", name, input: { chatIds: ["k"] }, output: null, status } }) as ThreadEvent;
    const name = "mcp__lotus__lotus_chat_wait";
    expect(queuePhase(two, stateOf([started("u1", "r1"), wait(name, "running")]))).toBe("ready");
    expect(queuePhase(two, stateOf([started("u1", "r1"), wait(name, "running"), wait(name, "completed")]))).toBe("waiting");
    expect(queuePhase(two, stateOf([started("u1", "r1"), wait("mcp__lotus__lotus_chat_list", "running")]))).toBe("waiting");
  });

  it("is ready once the turn completed", () => {
    expect(queuePhase(two, stateOf([started("u1", "r1"), ended("u1", "completed")]))).toBe("ready");
  });

  it("pauses after Stop or a failed turn: it never fires into a chat the user halted", () => {
    expect(queuePhase(two, stateOf([started("u1", "r1"), ended("u1", "interrupted")]))).toBe("paused");
    expect(queuePhase(two, stateOf([started("u1", "r1"), ended("u1", "failed")]))).toBe("paused");
  });

  it("pauses when restored after a reload", () => {
    expect(queuePhase({ ...two, held: true }, stateOf([started("u1", "r1"), ended("u1", "completed")]))).toBe("paused");
  });

  it("waits for the head it sent to arrive, so two never go at once", () => {
    const sent = takeHead(two)!.queue;
    const idle = stateOf([started("u1", "r1"), ended("u1", "completed")]);
    expect(queuePhase(sent, idle)).toBe("waiting");
    const arrived = stateOf([started("u1", "r1"), ended("u1", "completed"), started("u2", "q-a"), ended("u2", "completed")]);
    expect(queuePhase(release(sent, arrived), arrived)).toBe("ready");
  });

  it("does not send the head while it is open in its editor", () => {
    const idle = stateOf([started("u1", "r1"), ended("u1", "completed")]);
    expect(queuePhase(two, idle, "q-a")).toBe("waiting");
    expect(queuePhase(two, idle, "q-b")).toBe("ready");
  });

  it("waits with nothing queued, or no state yet", () => {
    expect(queuePhase(EMPTY_QUEUE, stateOf([]))).toBe("waiting");
    expect(queuePhase(two, null)).toBe("waiting");
  });
});

describe("queue changes", () => {
  it("takes the head, keeps the order, and tracks it in flight", () => {
    const taken = takeHead(two)!;
    expect(taken.head).toBe(a);
    expect(taken.queue).toEqual({ items: [b], held: false, inFlight: "q-a" });
    expect(takeHead(EMPTY_QUEUE)).toBeNull();
  });

  it("puts a head that failed to send back in front, paused", () => {
    const taken = takeHead(two)!;
    expect(putBack(taken.queue, taken.head)).toEqual({ items: [a, b], held: true, inFlight: null });
  });

  it("edits in place, and empty words remove the message", () => {
    expect(editMessage(two, "q-b", "write it to plans/").items.map((m) => m.text)).toEqual(["also check CI", "write it to plans/"]);
    expect(editMessage(two, "q-a", "  ").items).toEqual([b]);
  });

  it("removes one, and an empty queue holds nothing back", () => {
    expect(withoutMessage({ ...two, held: true }, "q-a")).toEqual({ items: [b], held: true, inFlight: null });
    expect(withoutMessage(withoutMessage({ ...two, held: true }, "q-a"), "q-b")).toEqual(EMPTY_QUEUE);
    expect(withoutMessage(two, "nope")).toBe(two);
  });

  it("clears the waiting messages but keeps tracking one already sent", () => {
    const sent = takeHead(two)!.queue;
    expect(clearQueue(sent)).toEqual({ items: [], held: false, inFlight: "q-a" });
    expect(clearQueue(EMPTY_QUEUE)).toBe(EMPTY_QUEUE);
  });

  it("release keeps the same object until the message arrived", () => {
    const sent = takeHead(two)!.queue;
    const before = stateOf([started("u1", "r1")]);
    expect(release(sent, before)).toBe(sent);
    expect(release(two, before)).toBe(two);
  });
});

describe("restoredQueue", () => {
  it("comes back held, without what was in flight", () => {
    expect(restoredQueue([a, b])).toEqual({ items: [a, b], held: true, inFlight: null });
  });

  it("drops what is not a message, and anything that is not a list", () => {
    expect(restoredQueue([a, { id: 1 }, null, "x"])).toEqual({ items: [a], held: true, inFlight: null });
    expect(restoredQueue(null)).toBe(EMPTY_QUEUE);
    expect(restoredQueue({ items: [a] })).toBe(EMPTY_QUEUE);
  });
});
