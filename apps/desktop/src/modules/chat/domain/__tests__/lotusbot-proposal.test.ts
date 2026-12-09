import { describe, expect, it } from "vitest";

import { PROPOSAL_KEPT, proposalCounts, proposalLines } from "../lotusbot-proposal";
import { decisionRecord } from "../requests";
import type { Interaction } from "../thread-event";

describe("proposalLines", () => {
  it("marks removed and added lines and keeps one line of context", () => {
    const lines = proposalLines("a\nb\nc\nd\ne", "a\nb\nC\nd\ne");
    expect(lines).toEqual([
      { sign: "gap", count: 1 },
      { sign: " ", text: "b" },
      { sign: "-", text: "c" },
      { sign: "+", text: "C" },
      { sign: " ", text: "d" },
      { sign: "gap", count: 1 },
    ]);
    expect(proposalCounts(lines)).toEqual({ added: 1, removed: 1 });
  });

  it("shows every line as added when the file was empty", () => {
    expect(proposalLines("", "one\ntwo")).toEqual([
      { sign: "+", text: "one" },
      { sign: "+", text: "two" },
    ]);
  });
});

describe("decisionRecord for a proposal", () => {
  const p: Interaction = {
    id: "g", kind: "proposal", itemId: null, target: "profile", toolName: "About you change", file: "profile.md",
    title: "Working hours", reason: null, before: "", after: "9–5",
  };
  it("says what happened to which file", () => {
    expect(decisionRecord(p, { decision: "allowed", message: null, answers: null, at: 1 })).toBe("Applied · About you · Working hours");
    expect(decisionRecord(p, { decision: "denied", message: PROPOSAL_KEPT, answers: null, at: 1 })).toBe("Kept current · About you · Working hours");
    expect(decisionRecord(p, { decision: "denied", message: "About you was edited in Settings after this was proposed", answers: null, at: 1 })).toBe(
      "Not applied · About you · Working hours — About you was edited in Settings after this was proposed",
    );
    expect(decisionRecord(p, { decision: "expired", message: null, answers: null, at: 1 })).toBe("Timed out after 30 min · About you · Working hours");
  });
});
