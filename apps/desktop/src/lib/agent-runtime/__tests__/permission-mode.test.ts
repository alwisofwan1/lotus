import { describe, expect, it } from "vitest";

import { applyPermissionMode, deriveGating } from "../agent-gating";

/**
 * The one moment a cell's permission posture can be chosen at all.
 *
 * ADR-8 (`plans/lotus-pocket`) accepts that a running cell cannot be turned back,
 * because `--dangerously-skip-permissions` is a process argument. Everything here is
 * about making the spawn honour what was asked, and `deriveGating` reading the same
 * command back is the check that the two halves agree.
 */
describe("applyPermissionMode", () => {
  it("leaves a bare interactive command alone in safe mode", () => {
    expect(applyPermissionMode(["claude"], "claude", "safe")).toEqual(["claude"]);
  });

  it("adds the runner's own opt-out flag in yolo mode", () => {
    expect(applyPermissionMode(["claude"], "claude", "yolo")).toEqual([
      "claude",
      "--dangerously-skip-permissions",
    ]);
    expect(applyPermissionMode(["codex"], "codex", "yolo")).toEqual([
      "codex",
      "--dangerously-bypass-approvals-and-sandbox",
    ]);
    expect(applyPermissionMode(["gemini"], "gemini", "yolo")).toEqual(["gemini", "--yolo"]);
  });

  /**
   * The case that makes safe mode mean something: a preset that already opted out.
   * Merely *not adding* a flag would leave the cell ungated while the operator was
   * told it would ask.
   */
  it("strips an inherited opt-out when safe is asked for", () => {
    expect(
      applyPermissionMode(["claude", "--dangerously-skip-permissions"], "claude", "safe"),
    ).toEqual(["claude"]);
  });

  it("does not double up a flag the command already carried", () => {
    expect(
      applyPermissionMode(["claude", "--dangerously-skip-permissions"], "claude", "yolo"),
    ).toEqual(["claude", "--dangerously-skip-permissions"]);
  });

  it("answers the same for the CodeSpace and canvas spellings of one runner", () => {
    expect(applyPermissionMode(["ccs", "hss"], "ccs-hss", "yolo")).toEqual([
      "ccs",
      "hss",
      "--dangerously-skip-permissions",
    ]);
  });

  /** A runner with no flag is returned untouched — it can never ask, and never will. */
  it("returns a hookless runner's command unchanged", () => {
    expect(applyPermissionMode(["cursor"], "cursor", "yolo")).toEqual(["cursor"]);
  });

  /**
   * The phone sends a stop from the host's scale (`spawn-tuning.ts`), not only the two legacy
   * words. Found live 2026-11-30: Pocket's default `manual` came out as
   * `--dangerously-skip-permissions`, because every word but `safe` was read as yolo.
   */
  it("keeps the gate on for the phone's asking stops", () => {
    expect(applyPermissionMode(["claude", "--dangerously-skip-permissions"], "claude", "manual"))
      .toEqual(["claude", "--permission-mode", "manual"]);
    expect(applyPermissionMode(["claude"], "claude", "auto"))
      .toEqual(["claude", "--permission-mode", "auto"]);
    expect(applyPermissionMode(["claude"], "claude", "plan"))
      .toEqual(["claude", "--permission-mode", "plan"]);
    expect(applyPermissionMode(["claude"], "claude", "acceptEdits"))
      .toEqual(["claude", "--permission-mode", "acceptEdits"]);
    expect(applyPermissionMode(["codex"], "codex", "read-only"))
      .toEqual(["codex", "--sandbox", "read-only", "--ask-for-approval", "on-request"]);
  });

  it("turns the gate off only for a stop that says so", () => {
    expect(applyPermissionMode(["claude"], "claude", "bypassPermissions"))
      .toEqual(["claude", "--dangerously-skip-permissions"]);
    expect(applyPermissionMode(["codex"], "codex", "full-access"))
      .toEqual(["codex", "--dangerously-bypass-approvals-and-sandbox"]);
  });

  /** A newer phone may send a word this build never read: asking too often beats never asking. */
  it("reads an unknown stop as gated", () => {
    expect(applyPermissionMode(["claude", "--dangerously-skip-permissions"], "claude", "someday"))
      .toEqual(["claude"]);
  });

  it("produces commands that gating reads back the way they were asked for", () => {
    const safe = applyPermissionMode(["claude"], "claude", "safe").join(" ");
    const yolo = applyPermissionMode(["claude"], "claude", "yolo").join(" ");

    expect(deriveGating("claude", safe)).toBe("asks");
    expect(deriveGating("claude", yolo)).toBe("skipped");
  });
});
