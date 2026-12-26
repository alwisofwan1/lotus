import { describe, expect, it, vi } from "vitest";
import { ClaudeSession } from "../claude-session";

const session = () => {
  const q = { setModel: vi.fn(async () => {}), applyFlagSettings: vi.fn(async () => {}) };
  const made = new ClaudeSession({ threadId: "t1", cwd: "/tmp", env: {}, claudePath: "claude", requestPermission: vi.fn(), onMessage: vi.fn(), onEnded: vi.fn() } as never);
  Object.assign(made, { q });
  return { made, q };
};

describe("ClaudeSession.setModel", () => {
  it("moves a running session to the model and its reasoning effort", async () => {
    const { made, q } = session();
    await made.setModel("opus", "high");
    expect(q.setModel).toHaveBeenCalledWith("opus");
    expect(q.applyFlagSettings).toHaveBeenCalledWith({ effortLevel: "high" });
  });

  it("leaves the effort alone when none, or one Claude does not have, is given", async () => {
    const { made, q } = session();
    await made.setModel("default");
    await made.setModel("haiku", "persistent");
    expect(q.setModel.mock.calls).toEqual([[undefined], ["haiku"]]);
    expect(q.applyFlagSettings).not.toHaveBeenCalled();
  });
});
