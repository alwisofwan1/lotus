import { act, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { pressBrowserTabKey } from "@/lib/browser-tab-key";
import { useCanvasProjectSwitch } from "../useCanvasProjectSwitch";

const proj = (id: string, lastOpenedAt: number): CodeCanvasProjectMeta =>
  ({ id, rootDir: `/work/${id}`, alias: null, position: 0, updatedAt: 0, lastOpenedAt });
const projects = [proj("a", 1), proj("b", 3), proj("c", 2)];

function setup(settle: (id: string) => string = (id) => id) {
  const focusAgent = vi.fn();
  let active = "a";
  const selectProject = vi.fn(async (id: string) => { active = settle(id); view.rerender(); });
  const view = renderHook(() => useCanvasProjectSwitch({
    projects, activeProjectId: active, nodes: [{ id: `${active}-agent` }], selectProject, focusAgent,
  }));
  return { view, focusAgent, selectProject };
}
const platform = (value: string) => vi.spyOn(window.navigator, "platform", "get").mockReturnValue(value);

afterEach(() => vi.restoreAllMocks());

describe("useCanvasProjectSwitch", () => {
  it("lands on the agent once the new board is there", async () => {
    const { view, focusAgent } = setup();
    await act(async () => view.result.current("b", "b-agent"));
    expect(focusAgent).toHaveBeenCalledExactlyOnceWith("b-agent");
  });

  it("focuses nothing when a later switch won, or the agent is gone", async () => {
    const overtaken = setup(() => "c");
    await act(async () => overtaken.view.result.current("b", "b-agent"));
    expect(overtaken.focusAgent).not.toHaveBeenCalled();
    overtaken.view.unmount();
    const gone = setup();
    await act(async () => gone.view.result.current("b", "closed-agent"));
    expect(gone.focusAgent).not.toHaveBeenCalled();
  });

  it.each(["MacIntel", "Win32"])("Ctrl+Tab goes back and forth between two projects on %s", async (os) => {
    platform(os);
    const { selectProject, view } = setup();
    const behind = vi.fn();
    const field = document.body.appendChild(document.createElement("textarea"));
    field.addEventListener("keydown", behind);
    const press = () => act(async () => { fireEvent.keyDown(field, { key: "Tab", code: "Tab", ctrlKey: true }); });
    await press();
    await press();
    await press();
    expect(selectProject.mock.calls.map(([id]) => id)).toEqual(["b", "a", "b"]);
    // A terminal behind it would send a Tab to its agent.
    expect(behind).not.toHaveBeenCalled();
    field.remove();
    view.unmount();
  });

  it.each(["MacIntel", "Win32"])("answers Ctrl+Tab from a browser page and from the code editor on %s", async (os) => {
    platform(os);
    const { selectProject } = setup();
    await act(async () => pressBrowserTabKey(false));
    const editor = document.body.appendChild(document.createElement("div"));
    editor.className = "monaco-editor";
    const input = editor.appendChild(document.createElement("textarea"));
    await act(async () => { fireEvent.keyDown(input, { key: "Tab", code: "Tab", ctrlKey: true }); });
    editor.remove();
    expect(selectProject.mock.calls.map(([id]) => id)).toEqual(["b", "a"]);
  });
});
