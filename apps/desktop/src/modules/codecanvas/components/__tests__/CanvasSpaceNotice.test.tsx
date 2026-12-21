import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CanvasSpaceNotice } from "../CanvasSpaceNotice";

describe("CanvasSpaceNotice", () => {
  it("draws nothing without a notice", () => {
    const { container } = render(<CanvasSpaceNotice notice={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("announces a status with its action", () => {
    const run = vi.fn();
    render(<CanvasSpaceNotice notice={{ key: "t", kind: "status", text: "Space created", action: { label: "Undo", run } }} />);
    expect(screen.getByRole("status")).toHaveTextContent("Space created");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(run).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Dismiss suggestion" })).toBeNull();
  });

  it("shows a suggestion as a note that can be dismissed", () => {
    const onDismiss = vi.fn();
    render(
      <CanvasSpaceNotice
        notice={{ key: "s", kind: "suggestion", text: "2 nodes in feat/x → make a Space?", action: { label: "Make a Space", run: vi.fn() }, onDismiss }}
      />,
    );
    expect(screen.getByRole("note", { name: "Space suggestion" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss suggestion" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
