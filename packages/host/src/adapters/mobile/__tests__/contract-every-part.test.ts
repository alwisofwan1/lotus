import { describe, expect, it } from "vitest";

import type { ConversationPage, Part } from "../../../types/conversation.js";
import { assertFixture } from "./support/fixtures.js";

/** Exhaustive over `Part["type"]`: a new part type does not compile until it is named here. */
const EVERY_PART_TYPE: Record<Part["type"], true> = {
  user_message: true, assistant_text: true, reasoning: true, tool_call: true, permission: true,
  question: true, gate: true, plan_update: true, mode_change: true, status: true, result: true,
  error: true, unknown: true,
};

const at = (seq: number) => ({ ts: 1785664800000 + seq, seq, provenance: "native" as const });

const parts: Part[] = [
  { id: "p-user", ...at(0), type: "user_message", text: "ship the release notes" },
  { id: "p-think", ...at(1), type: "reasoning", text: "The notes live in CHANGELOG.md.", redacted: false },
  {
    id: "p-read", ...at(2), type: "tool_call", toolCallId: "tc-1", toolName: "Read", title: "CHANGELOG.md",
    kind: "read", status: "completed", locations: [{ path: "CHANGELOG.md", line: 1 }],
    output: { text: "# Changelog", truncated: false },
  },
  { id: "p-plan", ...at(3), type: "plan_update", entries: [{ content: "Write the notes", priority: "high", status: "in_progress" }] },
  {
    id: "p-perm", ...at(4), type: "permission", requestId: "r-1", toolCallId: "tc-2", title: "Edit CHANGELOG.md",
    options: [{ key: "1", label: "Yes", kind: "allow_once" }, { key: "3", label: "No", kind: "reject_once" }],
    outcome: { selected: "1" },
  },
  {
    id: "p-ask", ...at(5), type: "question", requestId: "r-2",
    questions: [{ question: "Which version?", header: "Version", options: [{ label: "1.2.0", key: "1" }, { label: "2.0.0", key: "2" }] }],
    answered: { "Which version?": ["1.2.0"] },
  },
  {
    id: "p-gate", ...at(6), type: "gate", requestId: "r-3", title: "Push to a remote",
    target: "git push origin main", reason: "Pushing changes a shared branch.",
  },
  { id: "p-mode", ...at(7), type: "mode_change", modeId: "plan" },
  { id: "p-status", ...at(8), type: "status", state: "requires_action", detail: "waiting for approval" },
  { id: "p-text", ...at(9), type: "assistant_text", text: "The notes are ready.", state: "done", truncated: false },
  { id: "p-error", ...at(10), type: "error", message: "The remote refused the push.", recoverable: true },
  { id: "p-unknown", ...at(11), type: "unknown", rawType: "compact_boundary", summary: "The conversation was compacted." },
  {
    id: "p-result", ...at(12), type: "result", isError: false, numTurns: 1, durationMs: 4200,
    usage: { input: 1200, output: 300, cachedRead: 800, cachedWrite: 0 }, costUsd: 0.02,
  },
];

const expected = "expected" as const;
const page: ConversationPage = {
  paneId: "p-1",
  runner: "claude",
  capabilities: {
    turns: expected, text: expected, streaming: expected, reasoning: expected, toolCalls: expected,
    toolStatus: expected, diff: expected, output: expected, permission: expected, plan: expected,
    subagent: expected, usage: expected, mode: expected,
  },
  source: "file",
  turns: [{ turnId: "t-1", startedAt: 1785664800000, endedAt: 1785664804200, stopReason: "end_turn", parts }],
  hasMore: false,
};

describe("rest-conversation-every-part", () => {
  it("holds one part of every type the host can send", () => {
    expect(parts.map((p) => p.type).sort()).toEqual(Object.keys(EVERY_PART_TYPE).sort());
  });

  it("is the typed page above, so every stack reads parts the host can really write", () => {
    assertFixture("rest-conversation-every-part", page);
  });
});
