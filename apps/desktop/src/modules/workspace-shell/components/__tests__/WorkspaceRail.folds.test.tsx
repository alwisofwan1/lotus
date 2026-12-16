import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceRail } from "../WorkspaceRail";
import type { RailFrame, RailPane, RailWorkspace } from "@/modules/workspace-shell/types";
import { LotusSettingsProvider } from "@/modules/lotus-settings/lotus-settings-context";
import { settingsSectionStub } from "@/modules/lotus-settings/testing/settings-section-stub";

/** Group folds like a browser's tab groups: kept across reloads, searchable, the active pane in sight. */

const CLAUDE = { provider: "claude", label: "Claude", mark: { kind: "generic" } } as RailPane["runner"];
const A: RailPane = { id: "a", kind: "terminal", title: "Fix login", meta: "", persona: "Nara", runner: CLAUDE, activity: "needs-you" };
const B: RailPane = { id: "b", kind: "terminal", title: "Bima", meta: "", persona: "Bima", runner: CLAUDE, unread: true };
const C: RailPane = { id: "c", kind: "terminal", title: "Shell", meta: "" };
const DOCS: RailFrame = {
  id: "docs", name: "docs", color: "teal", initial: "D", paneCount: 2, paneIds: ["a", "b"], status: "needs-you", split: false, panes: [A, B],
};
const WS: RailWorkspace[] = [{ id: "lotus", name: "lotus", panes: [A, B, C], frames: [DOCS], loosePanes: [C] }];

function renderRail(overrides: Partial<React.ComponentProps<typeof WorkspaceRail>> = {}) {
  const props = {
    workspaces: WS,
    openWorkspaceIds: ["lotus"],
    activePaneId: "c",
    onToggleWorkspace: vi.fn(),
    onSelectPane: vi.fn(),
    ...overrides,
  };
  render(
    <LotusSettingsProvider sections={[settingsSectionStub("code", "codespace")]}>
      <WorkspaceRail {...props} />
    </LotusSettingsProvider>,
  );
  return props;
}

const head = () => screen.getByRole("button", { name: /^docs/ });

beforeEach(() => localStorage.clear());

describe("WorkspaceRail: group folds", () => {
  it("keeps a folded group folded after a reload", () => {
    renderRail();
    fireEvent.click(head());
    cleanup();
    renderRail();
    expect(head()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Fix login/ })).toBeNull();
    fireEvent.click(head());
    cleanup();
    renderRail();
    expect(head()).toHaveAttribute("aria-expanded", "true");
  });

  it("puts the asks, the unread results and the pane count on the folded chip", () => {
    renderRail();
    fireEvent.click(head());
    expect(screen.getByLabelText("1 waiting for you")).toBeTruthy();
    expect(screen.getByLabelText("1 finished, not opened")).toBeTruthy();
    expect(head().querySelector("[title='2 panes']")?.textContent).toBe("2");
  });

  it("keeps the pane on screen visible under its folded group, and only that one", () => {
    renderRail({ activePaneId: "b" });
    fireEvent.click(head());
    expect(head()).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: /^Bima/ })).toHaveAttribute("aria-current", "true");
    expect(screen.queryByRole("button", { name: /^Fix login/ })).toBeNull();
  });

  it("opens a folded group while a search is on, so a matching row can be seen", () => {
    renderRail();
    fireEvent.click(head());
    fireEvent.change(screen.getByRole("searchbox", { name: "Search panes" }), { target: { value: "nara" } });
    expect(screen.getByRole("button", { name: /^Fix login/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search panes" }), { target: { value: "" } });
    expect(head()).toHaveAttribute("aria-expanded", "false");
  });
});

describe("WorkspaceRail: arrow keys", () => {
  it("walks the visible rows with Up and Down, from and back to the search field", () => {
    renderRail();
    const search = screen.getByRole("searchbox", { name: "Search panes" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    const folder = screen.getByRole("button", { name: "lotus" });
    expect(document.activeElement).toBe(folder);
    fireEvent.keyDown(folder, { key: "ArrowDown" });
    expect(document.activeElement).toBe(head());
    fireEvent.keyDown(head(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Fix login/ }));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Shell/ }));
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(search);
  });

  it("folds with Left and unfolds with Right; Left on a member goes to its group", () => {
    renderRail();
    const row = screen.getByRole("button", { name: /^Fix login/ });
    row.focus();
    fireEvent.keyDown(row, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(head());
    fireEvent.keyDown(head(), { key: "ArrowLeft" });
    expect(head()).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(head(), { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Shell/ }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.keyDown(head(), { key: "ArrowRight" });
    expect(head()).toHaveAttribute("aria-expanded", "true");
  });

  it("collapses and expands a folder with Left and Right on its name", () => {
    const props = renderRail();
    const folder = screen.getByRole("button", { name: "lotus" });
    fireEvent.keyDown(folder, { key: "ArrowLeft" });
    expect(props.onToggleWorkspace).toHaveBeenCalledWith("lotus");
    fireEvent.keyDown(folder, { key: "ArrowRight" });
    expect(props.onToggleWorkspace).toHaveBeenCalledTimes(1);
  });
});

describe("WorkspaceRail: row subtitle", () => {
  it("names the agent's handle instead of repeating the runner the logo already shows", () => {
    renderRail();
    const fix = screen.getByRole("button", { name: /^Fix login/ });
    expect(fix.querySelector(".ws-rail-item-who")?.textContent).toBe("Nara");
    // Titled by its handle already: the runner word is what is left to say.
    const bima = screen.getByRole("button", { name: /^Bima/ });
    expect(bima.querySelector(".ws-rail-item-who")?.textContent).toBe("Claude");
  });
});
