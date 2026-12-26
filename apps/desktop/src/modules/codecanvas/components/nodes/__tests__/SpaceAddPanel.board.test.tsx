import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { SpaceAddPanel } from "../SpaceAddPanel";
import { FrameActionsContext, type FrameActions } from "../frame-actions-context";

const show = (reason: string | null) => {
  const spawn = vi.fn();
  const actions = { spawn, boardBlock: () => reason } as unknown as FrameActions;
  render(<FrameActionsContext.Provider value={actions}><SpaceAddPanel frameId="F" onDone={vi.fn()} /></FrameActionsContext.Provider>);
  return spawn;
};
const search = (value: string) => {
  const field = screen.getByRole("textbox");
  fireEvent.change(field, { target: { value } });
  fireEvent.keyDown(field, { key: "Enter" });
};

it("Board is found by 'draw' and added with Enter", () => {
  const spawn = show(null);
  search("draw");
  expect(spawn).toHaveBeenCalledWith("F", "board");
});

it("at the Space limit the tile is off and says why", () => {
  const spawn = show("All 4 Spaces are in use.");
  expect(screen.getByRole("button", { name: "New board" })).toBeDisabled();
  expect(screen.getByText("All 4 Spaces are in use.")).toBeInTheDocument();
  search("draw");
  expect(spawn).not.toHaveBeenCalled();
});
