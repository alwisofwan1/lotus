import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../CanvasZoomControl", async (orig) => ({
  ...(await orig<typeof import("../CanvasZoomControl")>()),
  useCanvasZoomActions: () => ({ zoom: 0.5, handleFitAll: vi.fn(), handleZoomIn: vi.fn(), handleZoomOut: vi.fn() }),
}));
vi.mock("../../hooks/useCodeCanvasProjectMemory", () => ({
  useCodeCanvasProjectMemory: () => ({ items: [{}, {}], refresh: vi.fn() }),
}));
vi.mock("../memory/CanvasProjectMemoryPanel", () => ({ CanvasProjectMemoryPanel: () => <div>memory panel</div> }));
vi.mock("@xyflow/react", () => ({ Panel: ({ children }: { children: React.ReactNode }) => <div data-testid="corner">{children}</div> }));

import { CanvasCornerControls } from "../CanvasCornerControls";

const rows = () => Array.from(screen.getByTestId("menu").querySelectorAll("button"), (i) => i.textContent);

function Harness({ projectId = "p1" }: { projectId?: string | null }) {
  const [pop, setPop] = useState<HTMLElement | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  return (
    <>
      <span data-testid="pop" ref={setPop} />
      <div data-testid="menu" ref={setMenu} />
      <CanvasCornerControls bounds={{ minZoom: 0.04, maxZoom: 1.25 }} nodeCount={3} projectId={projectId} slots={{ pop, menu }} />
    </>
  );
}

describe("CanvasCornerControls: Memory in the project menu", () => {
  it("keeps zoom in the corner and puts Memory in the project menu, its popover under the Top Bar", () => {
    render(<Harness />);
    const corner = screen.getByTestId("corner");
    expect(corner).toHaveTextContent("50%");
    expect(screen.getByRole("button", { name: /fit all canvas nodes/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /project memory/i })).toBeNull();
    expect(rows()).toEqual(["Memory2"]);

    fireEvent.click(screen.getByRole("button", { name: /^Memory/ }));
    expect(screen.getByTestId("pop")).toHaveTextContent("memory panel");
    expect(screen.getByRole("button", { name: /^Memory/ })).toHaveAttribute("aria-expanded", "true");
  });

  it("adds no menu rows without a project", () => {
    render(<Harness projectId={null} />);
    expect(rows()).toEqual([]);
  });
});
