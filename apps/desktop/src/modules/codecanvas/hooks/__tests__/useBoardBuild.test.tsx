import type { Node } from "@xyflow/react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { boardAgentStore } from "../../services/board-agent/board-agent-store";
import { useBoardBuild } from "../useBoardBuild";

const git = vi.hoisted(() => ({ tauriInvoke: vi.fn() }));
vi.mock("@/lib/tauri/runtime", async (load) => ({ ...(await load<object>()), ...git }));
vi.mock("../../services/board-agent/board-agent-chat", () => ({ boardThread: async () => "t-1", savePage: async () => "/tmp/login-form.html" }));

const page: Node = { id: "p", type: "shape", position: { x: 0, y: 0 }, width: 340, height: 520, data: { shape: "page", text: "<h1>Sign in</h1>", areaLabel: "Login form" } };
const nodes = [page];
const clean = { hasChanges: false };
const dirty = { hasChanges: true };

function setup() {
  const open = vi.fn(() => ({ id: "a-1", name: "Kai" }));
  const crew = { open, go: vi.fn() };
  const view = renderHook(() => useBoardBuild({ boardId: "board", cwd: "/tmp/acme-web", page, nodes, crew }));
  act(() => view.result.current.start());
  return { open, build: () => view.result.current };
}
const press = async (build: ReturnType<typeof setup>["build"]) => {
  let sent = false;
  await act(async () => { sent = await build().add("put it at /login"); });
  return sent;
};

beforeEach(() => {
  localStorage.clear();
  boardAgentStore.setJob("board", { id: "x", title: "", w: 0, h: 0, agentId: "x", agentName: "x", ask: "", at: 0 });
  git.tauriInvoke.mockReset();
});

describe("the git warning of Add to project", () => {
  it("says nothing when a commit holds everything", async () => {
    git.tauriInvoke.mockResolvedValue(clean);
    const { open, build } = setup();
    expect(await press(build)).toBe(true);
    expect(open).toHaveBeenCalledOnce();
    expect(build().risk).toBeNull();
  });

  it.each([
    ["no-git", () => Promise.reject("Not a git repository")],
    ["changes", () => Promise.resolve(dirty)],
    ["unknown", () => Promise.reject("Project folder is not there")],
  ] as const)("shows %s, and still sends", async (risk, answer) => {
    git.tauriInvoke.mockImplementation(answer);
    const { open, build } = setup();
    await waitFor(() => expect(build().risk).toBe(risk));
    expect(await press(build)).toBe(true);
    expect(open).toHaveBeenCalledOnce();
  });

  it("holds one press when the warning is new", async () => {
    git.tauriInvoke.mockResolvedValue(clean);
    const { open, build } = setup();
    await waitFor(() => expect(git.tauriInvoke).toHaveBeenCalled());
    git.tauriInvoke.mockResolvedValue(dirty);
    expect(await press(build)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(build().risk).toBe("changes");
    expect(await press(build)).toBe(true);
    expect(open).toHaveBeenCalledOnce();
  });

  it("looks again when the user comes back from another app", async () => {
    git.tauriInvoke.mockResolvedValue(dirty);
    const { build } = setup();
    await waitFor(() => expect(build().risk).toBe("changes"));
    git.tauriInvoke.mockResolvedValue(clean);
    act(() => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(build().risk).toBeNull());
  });
});
