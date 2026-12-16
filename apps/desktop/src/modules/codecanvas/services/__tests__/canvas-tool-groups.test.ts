import { describe, expect, it } from "vitest";
import { DEFAULT_LAST_USED, groupOfTool, rememberTool, resolveGroupClick } from "../canvas-tool-groups";

describe("canvas-tool-groups", () => {
  it("maps grouped tools to their group and leaves the rest ungrouped", () => {
    expect(groupOfTool("diamond")).toBe("shape");
    expect(groupOfTool("line")).toBe("shape");
    expect(groupOfTool("eraser")).toBe("pen");
    for (const t of ["select", "pan", "frame", "text"] as const) expect(groupOfTool(t)).toBeNull();
  });

  it("remembers a grouped tool and keeps identity when nothing changes", () => {
    const next = rememberTool(DEFAULT_LAST_USED, "arrow");
    expect(next).toEqual({ shape: "arrow", pen: "draw" });
    expect(rememberTool(next, "arrow")).toBe(next);
    expect(rememberTool(next, "select")).toBe(next);
  });

  it("first click picks the last-used tool; a click on the active group toggles the flyout", () => {
    const lastUsed = { shape: "ellipse", pen: "eraser" } as const;
    expect(resolveGroupClick("shape", "select", lastUsed)).toEqual({ kind: "select", tool: "ellipse" });
    expect(resolveGroupClick("pen", "rectangle", lastUsed)).toEqual({ kind: "select", tool: "eraser" });
    expect(resolveGroupClick("shape", "line", lastUsed)).toEqual({ kind: "toggle-flyout" });
  });
});
