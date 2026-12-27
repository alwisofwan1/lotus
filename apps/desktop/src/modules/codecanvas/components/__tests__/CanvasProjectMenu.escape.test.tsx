import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CanvasProjectMenu } from "../CanvasProjectMenu";

const props = { fallbackName: "", onSelectProject: vi.fn(), onOpenCanvases: vi.fn(), onNewProject: vi.fn(), onCloseProject: vi.fn() };

describe("CanvasProjectMenu Escape", () => {
  // Alone in its file: once any other root has rendered, React adds no listeners to `document` itself.
  // Next mounts React on `document`, where stopPropagation cannot hold back another document listener.
  it("closes one layer at a time when React's root is the document itself", () => {
    const project = { id: "p1", rootDir: "/repo/orbit", alias: null, position: 0, updatedAt: 0, lastOpenedAt: 0 };
    const { unmount } = render(
      <html lang="en"><body><CanvasProjectMenu {...props} projects={[project]} activeProjectId="p1" /></body></html>,
      { container: document as unknown as HTMLElement, baseElement: document as unknown as HTMLElement },
    );
    const button = (name: string) => document.querySelector<HTMLElement>(`[aria-label="${name}"]`)!;
    const escape = () => fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    fireEvent.click(button("Switch project"));
    fireEvent.click(button("More project actions"));
    escape();
    expect(document.querySelector("[role=menu]")).toBeNull();
    expect(document.querySelector("[role=dialog]")).not.toBeNull();
    escape();
    expect(document.querySelector("[role=dialog]")).toBeNull();
    unmount();
  });
});
