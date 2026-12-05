import { describe, expect, it } from "vitest";

import { heldIds, heldLabel, outcomeLabel, withoutHeld } from "../outbox";

describe("outbox", () => {
  const held = [
    { draftId: "d1", kind: "send_all" as const, dueMs: 5_000, covers: ["d1", "d2"] },
    { draftId: "r1", kind: "post_result" as const, dueMs: 6_000, covers: [] },
  ];

  it("hides every item a held action covers, and nothing else", () => {
    expect([...heldIds(held)].sort()).toEqual(["d1", "d2", "r1"]);
    const list = [{ id: "d1" }, { id: "d2" }, { id: "d3" }, { id: "r1" }];
    expect(withoutHeld(list, held)).toEqual([{ id: "d3" }]);
    expect(withoutHeld(list, [])).toBe(list);
  });

  it("names what waits and what became of it", () => {
    expect(heldLabel(held[0])).toBe("Sending all reviews (2)");
    expect(heldLabel(held[1])).toBe("Posting result");
    expect(outcomeLabel({ draftId: "d1", kind: "send", ok: true, message: null, url: "https://example.com" })).toBe("Review sent");
    expect(outcomeLabel({ draftId: "d1", kind: "discard", ok: false, message: "this is sent already", url: null })).toBe("Not discarded: this is sent already");
  });
});
