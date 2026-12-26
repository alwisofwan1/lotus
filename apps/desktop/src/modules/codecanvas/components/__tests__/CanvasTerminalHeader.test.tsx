import { render, screen, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";

vi.mock("@xyflow/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/react")>();
  return { ...actual, Handle: () => null };
});

import { CanvasTerminalHeader } from "../nodes/CanvasTerminalHeader";
import type { CanvasTerminalHeaderProps } from "../nodes/CanvasTerminalHeader";

function makeProps(overrides?: Partial<CanvasTerminalHeaderProps>): CanvasTerminalHeaderProps {
  return {
    terminalNumber: 1,
    runtimeStatus: "idle",
    activity: "idle",
    currentCwd: "/projects/app",
    assignedWorktree: null,
    onKill: vi.fn(),
    ...overrides,
  };
}

describe("CanvasTerminalHeader", () => {
  describe("identity", () => {
    it("shows the terminal number", () => {
      render(<CanvasTerminalHeader {...makeProps({ terminalNumber: 3 })} />);
      expect(screen.getByText(/terminal 3/i)).toBeInTheDocument();
    });

    it("says Starting while the runtime starts", () => {
      render(<CanvasTerminalHeader {...makeProps({ runtimeStatus: "starting" })} />);
      expect(screen.getByRole("status")).toHaveTextContent("Starting");
    });

    it("opens rename with a right-click and commits with Enter", () => {
      const onRename = vi.fn();
      render(<CanvasTerminalHeader {...makeProps({ label: "API server", onRename })} />);

      const name = screen.getByText("API server");
      fireEvent.contextMenu(name);
      const input = screen.getByRole("textbox", { name: "Terminal name" });
      fireEvent.change(input, { target: { value: "Test runner" } });
      fireEvent.keyDown(input, { key: "Enter" });

      expect(onRename).toHaveBeenCalledWith("Test runner");
    });

    it.each([["Enter", 1], ["Escape", 0]])("%s ends the rename and hands the keyboard back", (key, saves) => {
      const onRename = vi.fn();
      const onRenameEnd = vi.fn();
      render(<CanvasTerminalHeader {...makeProps({ label: "API server", onRename, onRenameEnd })} />);
      fireEvent.contextMenu(screen.getByText("API server"));
      const input = screen.getByRole("textbox", { name: "Terminal name" });
      fireEvent.change(input, { target: { value: "Test runner" } });
      expect(onRenameEnd).not.toHaveBeenCalled();
      fireEvent.keyDown(input, { key });
      expect(onRenameEnd).toHaveBeenCalledOnce();
      expect(onRename).toHaveBeenCalledTimes(saves);
    });

    it("does not pull the keyboard back when a click elsewhere ends the rename", () => {
      const onRenameEnd = vi.fn();
      render(<CanvasTerminalHeader {...makeProps({ label: "API server", onRename: vi.fn(), onRenameEnd })} />);
      fireEvent.contextMenu(screen.getByText("API server"));
      fireEvent.blur(screen.getByRole("textbox", { name: "Terminal name" }));
      expect(onRenameEnd).not.toHaveBeenCalled();
    });

    it("does not enter rename mode on double-click", () => {
      render(<CanvasTerminalHeader {...makeProps({ label: "API server", onRename: vi.fn() })} />);

      fireEvent.doubleClick(screen.getByText("API server"));

      expect(screen.queryByRole("textbox", { name: "Terminal name" })).not.toBeInTheDocument();
    });
  });

  // Pane Header kit: the status speaks only when something happens.
  describe("status pill", () => {
    it("says Running while a command runs", () => {
      render(<CanvasTerminalHeader {...makeProps({ runtimeStatus: "live", activity: "running" })} />);
      expect(screen.getByRole("status")).toHaveTextContent("Running");
    });

    it("stays quiet when live but not working", () => {
      render(<CanvasTerminalHeader {...makeProps({ runtimeStatus: "live", activity: "idle" })} />);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("ignores activity when not live, and says Failed on a failure", () => {
      const { rerender } = render(<CanvasTerminalHeader {...makeProps({ runtimeStatus: "exited", activity: "running" })} />);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      rerender(<CanvasTerminalHeader {...makeProps({ runtimeStatus: "failed" })} />);
      expect(screen.getByRole("status")).toHaveTextContent("Failed");
    });
  });

  // Revamp (ADR-0033): cwd/worktree is inline in the single header row (no second path row).
  describe("location (cwd / worktree)", () => {
    it("shows the cwd folder name when no worktree is assigned", () => {
      render(<CanvasTerminalHeader {...makeProps({ currentCwd: "/projects/my-app" })} />);
      expect(screen.getByText("my-app")).toBeInTheDocument();
    });

    it("shows the assigned worktree branch instead of cwd when worktree is set", () => {
      render(<CanvasTerminalHeader {...makeProps({
        currentCwd: "/projects/my-app",
        assignedWorktree: "feature/login-red-bg",
      })} />);
      expect(screen.getByText("feature/login-red-bg")).toBeInTheDocument();
      expect(screen.queryByText("my-app")).not.toBeInTheDocument();
    });

    it("applies the worktree class to the location when a worktree is assigned", () => {
      render(<CanvasTerminalHeader {...makeProps({ assignedWorktree: "feature/foo" })} />);
      expect(document.querySelector(".cth-loc--worktree")).toBeInTheDocument();
    });
  });

  describe("action bar", () => {
    it("keeps only the window controls: no WT or browser button", () => {
      render(<CanvasTerminalHeader {...makeProps()} />);
      expect(screen.queryByRole("button", { name: "Worktree" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Open browser preview" })).toBeNull();
      const kill = screen.getByRole("button", { name: "Kill terminal" });
      expect(kill).toHaveClass("pane-ctl");
      expect(kill.querySelector("svg")).not.toBeNull();
    });

    it("has no SK (Skill) button", () => {
      render(<CanvasTerminalHeader {...makeProps()} />);
      expect(screen.queryByRole("button", { name: "Skill" })).toBeNull();
    });

    it("calls onKill when Kill is clicked", () => {
      const onKill = vi.fn();
      render(<CanvasTerminalHeader {...makeProps({ onKill })} />);
      fireEvent.click(screen.getByRole("button", { name: "Kill terminal" }));
      expect(onKill).toHaveBeenCalledOnce();
    });
  });
});
