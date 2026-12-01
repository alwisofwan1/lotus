import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LayoutTemplate } from "@/modules/codespace/components/types";
import { useCodeSpaceWorkspaceManager } from "@/modules/codespace/hooks/useCodeSpaceWorkspaceManager";
import { closeEmbeddedBrowserPreview } from "@/lib/tauri/browser-preview";

vi.mock("@/lib/tauri/browser-preview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tauri/browser-preview")>()),
  closeEmbeddedBrowserPreview: vi.fn(async () => {}),
}));

const twoPaneTemplate: LayoutTemplate = {
  id: "pair",
  name: "Pair",
  label: "Pair",
  description: "Two panes",
  rows: 1,
  cols: 2,
  sessions: 2,
};

describe("useCodeSpaceWorkspaceManager browser webviews", () => {
  beforeEach(() => {
    vi.mocked(closeEmbeddedBrowserPreview).mockClear();
  });

  it("persists browser pane URL changes in workspace state", () => {
    const { result } = renderHook(() => useCodeSpaceWorkspaceManager());

    act(() => {
      result.current.createWorkspace(
        twoPaneTemplate,
        "/tmp/project-browser",
        ["", ""],
        "Browser",
        ["browser", "terminal"],
      );
    });

    const workspaceId = result.current.workspaces[0]?.id;
    const browserCell = result.current.workspaces[0]?.cells.find((cell) => cell.type === "browser");
    expect(workspaceId).toBeTruthy();
    expect(browserCell?.id).toBeTruthy();

    act(() => {
      result.current.updateBrowserCellUrl(workspaceId!, browserCell!.id, "https://example.com/dashboard");
    });

    expect(result.current.workspaces[0]?.cells.find((cell) => cell.id === browserCell!.id)).toEqual(
      expect.objectContaining({
        type: "browser",
        url: "https://example.com/dashboard",
      }),
    );
  });

  it("destroys native browser webviews only when their pane is removed", () => {
    const { result } = renderHook(() => useCodeSpaceWorkspaceManager());

    act(() => {
      result.current.createWorkspace(
        twoPaneTemplate,
        "/tmp/project-browser",
        ["", ""],
        "Browser",
        ["browser", "terminal"],
      );
    });

    const workspaceId = result.current.workspaces[0]?.id;
    const browserCell = result.current.workspaces[0]?.cells.find((cell) => cell.type === "browser");
    expect(workspaceId).toBeTruthy();
    expect(browserCell?.id).toBeTruthy();

    act(() => {
      result.current.removePane(workspaceId!, browserCell!.id);
    });

    expect(closeEmbeddedBrowserPreview).toHaveBeenCalledWith(`code-${browserCell!.id}`);
  });
});
