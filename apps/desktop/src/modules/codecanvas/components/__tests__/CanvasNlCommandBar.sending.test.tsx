import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { CanvasNlCommandBar } from "../CanvasNlCommandBar";
import { agentStatusRegistry } from "../../services/agent-status-registry";
import { agentReplyRegistry } from "../../services/agent-reply-registry";
import { resetVoiceInputStoreForTests, setVoiceInputSetting } from "../../hooks/useVoiceInputSettings";

// The bar's typed send to a focused agent, and its target label following the agent roster.
vi.mock("../../services/nl-model-transport", () => ({
  createNlModelCaller: () => ({ call: async () => '{"action":"arrange"}', dispose: () => {} }),
}));
vi.mock("@/lib/tauri-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri-api")>()),
  nlComplete: () => Promise.reject(new Error("no BYOK key in tests")),
}));

const field = () => screen.getByLabelText("Natural-language command");
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const focusedSkye = { id: "a-skye", type: "agent", position: { x: 0, y: 0 }, selected: true, data: { name: "Skye" } } as never;

afterEach(() => {
  agentStatusRegistry.list().forEach((a) => agentStatusRegistry.remove(a.id));
  resetVoiceInputStoreForTests();
});

describe("composer — sending to an agent", () => {
  it("says where a typed send is going until its write lands", async () => {
    setVoiceInputSetting("polish", false);
    agentStatusRegistry.publish({ id: "a-skye", name: "Skye", status: "running" });
    let finish: () => void = () => {};
    const sendReply = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const unregister = agentReplyRegistry.register("a-skye", { canReply: () => true, accepts: () => true, sendReply });
    try {
      render(<CanvasNlCommandBar runCommand={vi.fn()} nodes={[focusedSkye]} cwd="/repo" />);
      type("look at the failing login tests");
      fireEvent.keyDown(field(), { key: "Enter" });
      await waitFor(() => expect(sendReply).toHaveBeenCalled());
      expect(field()).toHaveAttribute("placeholder", "Sending to Skye…");
      await act(async () => finish());
      await waitFor(() => expect(field()).not.toHaveAttribute("placeholder", "Sending to Skye…"));
    } finally {
      unregister();
    }
  });

  it("re-reads the target when an addressed agent registers, with no keystroke", () => {
    // Before Rex is live, "Rex, …" is prose Lotus must decide on; once Rex registers, the fast path
    // knows the name and the label drops "will decide" — without the user touching the field.
    const rex = { id: "a-rex", type: "agent", position: { x: 0, y: 0 }, selected: false, data: { name: "Rex" } } as never;
    render(<CanvasNlCommandBar runCommand={vi.fn()} nodes={[rex]} cwd="/repo" />);
    type("Rex, look at the failing login tests");
    const label = () => document.querySelector(".canvas-nl-target")?.textContent ?? "";
    const before = label();
    act(() => agentStatusRegistry.publish({ id: "a-rex", name: "Rex", status: "running" }));
    expect({ before, after: label() }).toEqual({ before: "Lotus, Lotus will decide", after: "Lotus" });
  });
});
