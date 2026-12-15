import { describe, expect, it } from "vitest";

import { TurnQueue, type QueuedPrompt } from "../turn-queue.js";

const said = (text: string): QueuedPrompt => ({ text, attachments: [] });

describe("TurnQueue", () => {
  it("sends at once when no turn runs", () => {
    const sent: string[] = [];
    const q = new TurnQueue((p) => sent.push(p.text));
    q.offer(said("one"));
    expect(sent).toEqual(["one"]);
  });

  it("holds what arrives while a turn runs, and sends it, in order, one per ended turn", () => {
    const sent: string[] = [];
    const q = new TurnQueue((p) => sent.push(p.text));
    q.offer(said("one"));
    q.offer(said("two"));
    q.offer(said("three"));
    expect(sent).toEqual(["one"]);
    expect(q.waiting).toBe(2);
    q.turnEnded();
    expect(sent).toEqual(["one", "two"]);
    q.turnEnded();
    expect(sent).toEqual(["one", "two", "three"]);
    q.turnEnded();
    q.offer(said("four"));
    expect(sent).toEqual(["one", "two", "three", "four"]);
  });

  it("ignores a turn end it did not wait for", () => {
    const sent: string[] = [];
    const q = new TurnQueue((p) => sent.push(p.text));
    q.turnEnded();
    q.offer(said("one"));
    q.offer(said("two"));
    expect(sent).toEqual(["one"]);
  });
});
