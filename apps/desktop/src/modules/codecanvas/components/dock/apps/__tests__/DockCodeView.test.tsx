import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ editorReadFileFor: vi.fn(), editorWriteFileFor: vi.fn(), editorIndexFilesFor: vi.fn() }));

vi.mock("@/lib/tauri-api", () => ({ isTauri: () => true, getSettings: vi.fn().mockResolvedValue({}), editorReadFile: vi.fn(), editorWriteFile: vi.fn() }));
vi.mock("@/lib/tauri/codespace", () => ({
  editorReadFileFor: io.editorReadFileFor,
  editorWriteFileFor: io.editorWriteFileFor,
  editorIndexFilesFor: io.editorIndexFilesFor,
  codespaceGitDiffFileContentFor: vi.fn(),
  codespaceGitRepoSummaryFor: vi.fn().mockResolvedValue(null),
  codespaceGitStatusFor: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/modules/codespace/components/workbench/WorkbenchEditor", () => ({
  WorkbenchEditor: ({ content, filePath }: { content: string; filePath: string | null }) => (
    <div data-testid="workbench-editor" data-file={filePath}>
      {content}
    </div>
  ),
}));

const { DockCodeView } = await import("../DockCodeView");
const { agentStateRegistry } = await import("../../../../services/narration/agent-state-registry");
const { createAgentStatusRegistry } = await import("../../../../services/agent-status-registry");

const disk = (content: string) => ({ content, mtime: 10, sizeBytes: content.length, binary: false });

describe("DockCodeView", () => {
  beforeEach(() => {
    io.editorReadFileFor.mockReset().mockImplementation(async () => disk("body"));
    io.editorIndexFilesFor.mockReset().mockResolvedValue({ files: ["/r1/src/a.ts", "/r1/src/b.ts"], truncated: false });
  });
  afterEach(() => {
    agentStateRegistry.clear("pane-skye");
  });

  it("says there is nothing to edit when the board has no folder", () => {
    render(<DockCodeView rootDir={null} />);
    expect(screen.getByText(/Open a project on this board/)).toBeInTheDocument();
  });

  it("lists what this board changed; a row opens the editor over the list, and Back returns", async () => {
    const registry = createAgentStatusRegistry();
    registry.publish({ id: "pane-skye", name: "Skye", status: "running" } as never);
    agentStateRegistry.observe({ kind: "tool_post", tag: "tool_post_success", paneId: "pane-skye", ts: 5, filePath: "/r2/src/b.ts", toolName: "Edit" } as never);
    const onOpenFileFromAgent = vi.fn();
    const user = userEvent.setup();
    render(<DockCodeView rootDir="/r2" registry={registry} onOpenFileFromAgent={onOpenFileFromAgent} />);
    expect(screen.getByRole("heading", { name: "Code" })).toBeInTheDocument();
    const group = screen.getByRole("region", { name: "Changed by this board" });
    const row = await within(group).findByRole("button", { name: (name) => name.includes("b.ts") && !name.startsWith("Open") });
    expect(row).toHaveTextContent("Skye · src/b.ts");

    await user.click(within(group).getByRole("button", { name: "Open b.ts on board" }));
    expect(onOpenFileFromAgent).toHaveBeenCalledWith("/r2/src/b.ts", "pane-skye");

    await user.click(row);
    await waitFor(() => expect(screen.getByTestId("workbench-editor")).toHaveAttribute("data-file", "/r2/src/b.ts"));
    await user.click(screen.getByRole("button", { name: "Code" }));
    expect(screen.queryByTestId("workbench-editor")).toBeNull();
    // The file stays open in a tab, listed under Open.
    expect(within(screen.getByRole("region", { name: "Open" })).getByRole("button", { name: (name) => name.includes("b.ts") })).toBeInTheDocument();
  });

  it("an open request from the board shows the editor, and Show on board hands the file back", async () => {
    const onShowOnBoard = vi.fn();
    const user = userEvent.setup();
    render(<DockCodeView rootDir="/r3" request={{ path: "/r3/a.ts", seq: 1 }} onShowOnBoard={onShowOnBoard} />);
    await screen.findByTestId("workbench-editor");
    expect(screen.getByText(/opened from a\.ts on the board/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show on board" }));
    expect(onShowOnBoard).toHaveBeenCalledWith("/r3/a.ts");
  });

  it("Enter in the find row searches the whole project with the quick open", async () => {
    const user = userEvent.setup();
    render(<DockCodeView rootDir="/r1" />);
    await user.type(screen.getByRole("searchbox"), "b.ts{Enter}");
    const box = await screen.findByPlaceholderText("Go to file…");
    expect(box).toHaveValue("b.ts");
    expect(io.editorIndexFilesFor).toHaveBeenCalledWith(null, "/r1");
    await act(async () => {});
  });
});
