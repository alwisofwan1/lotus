import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EMPTY_QUEUE, enqueue, takeHead, type QueuedMessage } from "../../domain/queue";

// The store is module state: each test loads a fresh copy over the localStorage it leaves.
const fresh = async () => {
  vi.resetModules();
  return import("../useChatQueue");
};
const a: QueuedMessage = { id: "q-a", text: "also check CI", attachments: [] };
const b: QueuedMessage = { id: "q-b", text: "then write the plan", attachments: [] };

describe("useChatQueue", () => {
  beforeEach(() => localStorage.clear());

  it("shares one queue between every page showing the thread, and updates them together", async () => {
    const { useChatQueue, updateQueue } = await fresh();
    const one = renderHook(() => useChatQueue("t1"));
    const two = renderHook(() => useChatQueue("t1"));
    act(() => void updateQueue("t1", (q) => enqueue(q, a)));
    expect(one.result.current.items).toEqual([a]);
    expect(two.result.current).toBe(one.result.current);
  });

  it("takes the head once: a second taker sees what the first left", async () => {
    const { readQueue, updateQueue } = await fresh();
    updateQueue("t1", (q) => enqueue(enqueue(q, a), b));
    const take = () => updateQueue("t1", (q) => (q.inFlight ? q : (takeHead(q)?.queue ?? q)));
    take();
    take();
    expect(readQueue("t1")).toEqual({ items: [b], held: false, inFlight: "q-a" });
  });

  it("survives a reload held, and forgets a thread that is gone", async () => {
    const first = await fresh();
    first.updateQueue("t1", (q) => enqueue(q, a));
    first.updateQueue("t2", (q) => enqueue(q, b));
    const second = await fresh();
    expect(second.readQueue("t1")).toEqual({ items: [a], held: true, inFlight: null });
    second.pruneQueues(["t1"]);
    expect(localStorage.getItem("lotus.chat.queue.t2")).toBeNull();
    expect(second.readQueue("t2")).toEqual(EMPTY_QUEUE);
  });

  it("removes the stored copy once the queue is empty", async () => {
    const { updateQueue } = await fresh();
    updateQueue("t1", (q) => enqueue(q, a));
    expect(localStorage.getItem("lotus.chat.queue.t1")).not.toBeNull();
    updateQueue("t1", () => EMPTY_QUEUE);
    expect(localStorage.getItem("lotus.chat.queue.t1")).toBeNull();
  });

  it("reads as empty with no thread open", async () => {
    const { useChatQueue } = await fresh();
    expect(renderHook(() => useChatQueue(null)).result.current).toEqual(EMPTY_QUEUE);
  });
});
