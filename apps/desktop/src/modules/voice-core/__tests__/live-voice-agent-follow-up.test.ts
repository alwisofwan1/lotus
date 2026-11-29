import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateAssistantSettings } from "../assistant/assistant-settings";
import { reportAgentTurnEnd, useLiveVoiceAgentFollowUp } from "../live-voice-agent-follow-up";

function setup(active = true) {
  const say = vi.fn();
  const note = vi.fn();
  const hook = renderHook((props: { active: boolean }) => useLiveVoiceAgentFollowUp({ active: props.active, say, note }), { initialProps: { active } });
  return { say, note, hook };
}

describe("useLiveVoiceAgentFollowUp", () => {
  beforeEach(() => updateAssistantSettings({ readback: "short" }));

  it("only says the agent is done when results are not read aloud", () => {
    updateAssistantSettings({ readback: "off" });
    const { say, hook } = setup();
    act(() => hook.result.current.noteSent({ name: "Kai" }));
    act(() => reportAgentTurnEnd({ name: "Kai" }));
    expect(say).toHaveBeenCalledWith(expect.stringContaining("that Kai has finished"));
  });

  it("speaks up once when an agent it sent work to finishes, matched by pane id", () => {
    const { say, note, hook } = setup();
    act(() => hook.result.current.noteSent({ id: "pane-1", name: "Rei" }));
    act(() => reportAgentTurnEnd({ id: "pane-1" }));
    expect(note).toHaveBeenCalledWith("Rei is done", true);
    expect(say).toHaveBeenCalledWith(expect.stringContaining('read_agent_output with target "Rei"'));
    act(() => reportAgentTurnEnd({ id: "pane-1" }));
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("matches by name, and ignores agents it sent nothing to", () => {
    const { say, hook } = setup();
    act(() => hook.result.current.noteSent({ name: "Kai" }));
    act(() => reportAgentTurnEnd({ id: "other", name: "Nao" }));
    expect(say).not.toHaveBeenCalled();
    act(() => reportAgentTurnEnd({ name: "kai" }));
    expect(say).toHaveBeenCalledTimes(1);
  });

  it("forgets outstanding work when the session ends", () => {
    const { say, hook } = setup();
    act(() => hook.result.current.noteSent({ name: "Kai" }));
    hook.rerender({ active: false });
    hook.rerender({ active: true });
    act(() => reportAgentTurnEnd({ name: "Kai" }));
    expect(say).not.toHaveBeenCalled();
  });
});
