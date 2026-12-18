import { describe, expect, it, vi } from "vitest";
import { pickSpaceNotice } from "../canvas-space-notice";
import type { FrameSuggestion } from "../canvas-frame-suggestion";

const suggestion: FrameSuggestion = { context: "feat/x", memberIds: ["a", "b"], key: "feat/x:a,b" };
const base = { onUndo: vi.fn(), onAcceptSuggestion: vi.fn(), onDismissSuggestion: vi.fn() };

describe("pickSpaceNotice — one line in the Notice Lane", () => {
  it("shows nothing when there is nothing to say", () => {
    expect(pickSpaceNotice({ ...base, toast: null, suggestion: null })).toBeNull();
  });

  it("offers Undo on a membership toast", () => {
    const onUndo = vi.fn();
    const notice = pickSpaceNotice({ ...base, onUndo, toast: { text: "Space Auth dibuat" }, suggestion: null });
    expect(notice).toMatchObject({ kind: "status", text: "Space Auth dibuat", action: { label: "Undo" } });
    notice!.action!.run();
    expect(onUndo).toHaveBeenCalledOnce();
    expect(notice!.onDismiss).toBeUndefined();
  });

  it("offers Go there after Undo when a pane was moved to another Space", () => {
    const go = vi.fn();
    const notice = pickSpaceNotice({ ...base, toast: { text: "Kai moved to Space 2", go }, suggestion: null });
    expect(notice).toMatchObject({ text: "Kai moved to Space 2", action: { label: "Undo" }, secondary: { label: "Go there" } });
    notice!.secondary!.run();
    expect(go).toHaveBeenCalledOnce();
    expect(pickSpaceNotice({ ...base, toast: { text: "Masuk ke Orbit" }, suggestion: null })!.secondary).toBeUndefined();
  });

  it("gives a plain notice (a refused create) no Undo", () => {
    const notice = pickSpaceNotice({ ...base, toast: { text: "Maksimal 4 Space", notice: true }, suggestion: null });
    expect(notice).toMatchObject({ kind: "status", text: "Maksimal 4 Space" });
    expect(notice!.action).toBeUndefined();
  });

  it("lets feedback on what the user just did win over a suggestion", () => {
    const notice = pickSpaceNotice({ ...base, toast: { text: "Space dibuat" }, suggestion });
    expect(notice!.kind).toBe("status");
  });

  it("turns a suggestion into an offer the user can take or dismiss by its key", () => {
    const onAcceptSuggestion = vi.fn();
    const onDismissSuggestion = vi.fn();
    const notice = pickSpaceNotice({ ...base, onAcceptSuggestion, onDismissSuggestion, toast: null, suggestion });
    expect(notice).toMatchObject({ kind: "suggestion", text: "2 node di feat/x → Jadikan Space?", action: { label: "Jadikan Space" } });
    notice!.action!.run();
    notice!.onDismiss!();
    expect(onAcceptSuggestion).toHaveBeenCalledOnce();
    expect(onDismissSuggestion).toHaveBeenCalledWith("feat/x:a,b");
  });

  it("keys each message apart, so the lane replays its entrance on a new one", () => {
    const a = pickSpaceNotice({ ...base, toast: { text: "one" }, suggestion: null });
    const b = pickSpaceNotice({ ...base, toast: { text: "two" }, suggestion: null });
    expect(a!.key).not.toBe(b!.key);
  });
});
