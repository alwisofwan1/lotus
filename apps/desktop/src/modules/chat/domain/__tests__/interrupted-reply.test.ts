import { describe, expect, it } from "vitest";

import { threadEventEnvelopeSchema, type ThreadEventEnvelope } from "../thread-event";
import { applyThreadEvents, emptyThreadState } from "../thread-state";

// The events the Rust store keeps after a bridge crash (chat_runtime/tests.rs): parsed through the
// wire schema first, so a shape the frontend would drop fails here.
const replay = (events: unknown[]) =>
  applyThreadEvents(
    emptyThreadState("t"),
    events.map((event, i): ThreadEventEnvelope => threadEventEnvelopeSchema.parse({ threadId: "t", seq: i + 1, at: 1000 + i, event })),
  );

describe("a turn the bridge could not finish", () => {
  it("shows the words an interrupted reply had streamed", () => {
    const state = replay([
      { type: "turn/requested", input: { text: "hi", clientRequestId: "c1" } },
      { type: "turn/started", turnId: "t1", input: { text: "hi", clientRequestId: "c1" } },
      { type: "item/started", turnId: "t1", item: { id: "a", kind: "agentMessage", status: "running", text: "" } },
      { type: "item/completed", turnId: "t1", item: { id: "a", kind: "agentMessage", status: "interrupted", text: "Hello" } },
      { type: "turn/completed", turnId: "t1", status: "failed", error: "boom", usage: null },
    ]);
    expect(state.turns).toHaveLength(1);
    expect(state.turns[0].items[0].item).toMatchObject({ status: "interrupted", text: "Hello" });
  });

  it("keeps a message the bridge never took in as a failed turn with its words", () => {
    const state = replay([
      { type: "turn/requested", input: { text: "please fix the build", clientRequestId: "c1" } },
      { type: "turn/started", turnId: "undelivered-c1", input: { text: "please fix the build", clientRequestId: "c1" } },
      { type: "turn/completed", turnId: "undelivered-c1", status: "failed", error: "Not delivered — the chat bridge stopped.", usage: null },
      { type: "session/ended", error: "boom" },
    ]);
    expect(state.turns).toHaveLength(1);
    expect(state.turns[0]).toMatchObject({
      status: "failed",
      error: "Not delivered — the chat bridge stopped.",
      input: { text: "please fix the build" },
    });
  });

  it("draws nothing for a turn request by itself", () => {
    const before = emptyThreadState("t");
    expect(replay([{ type: "turn/requested", input: { text: "hi", clientRequestId: "c1" } }])).toEqual({ ...before, lastSeq: 1 });
  });
});
