import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import { CanvasesModal } from "../CanvasesModal";

vi.mock("../CanvasSphere", () => ({ CanvasSphere: () => null }));

const proj = (id: string, name: string): CodeCanvasProjectMeta =>
  ({ id, rootDir: `/work/${name}`, alias: null, position: 0, updatedAt: 1, lastOpenedAt: 1 });

function askToClose(name: string) {
  const onCloseProject = vi.fn();
  const onClose = vi.fn();
  render(
    <CanvasesModal
      open projects={[proj("p1", "acme-web"), proj("p2", "orbit")]} activeProjectId="p2" nodeCountsByProject={new Map()}
      onOpen={vi.fn()} onCreate={vi.fn()} onClose={onClose} onRenameProject={vi.fn()} onCopyProjectPath={vi.fn()} onCloseProject={onCloseProject}
    />,
  );
  fireEvent.click(screen.getByRole("tab", { name: "Grid" }));
  fireEvent.contextMenu(screen.getByRole("button", { name: `Open ${name}` }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Close project…" }));
  // The click must not reach the backdrop: that closes the screen, and the question with it.
  expect(onClose).not.toHaveBeenCalled();
  return onCloseProject;
}

// Closing deletes the project's layout and notes, and there is no undo.
describe("CanvasesModal close", () => {
  it.each([["acme-web", "p1"], ["orbit", "p2"]])("asks before closing %s, on screen or not", (name, id) => {
    const onCloseProject = askToClose(name);
    expect(screen.getByRole("alertdialog", { name: `Close ${name}?` })).toHaveTextContent("deletes its canvas layout and notes");
    expect(onCloseProject).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close project" }));
    expect(onCloseProject).toHaveBeenCalledExactlyOnceWith(id);
  });

  it("keeps the project on Keep", () => {
    const onCloseProject = askToClose("acme-web");
    expect(screen.getByRole("button", { name: "Keep" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onCloseProject).not.toHaveBeenCalled();
  });
});
