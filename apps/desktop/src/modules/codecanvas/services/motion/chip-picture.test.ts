import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import { chipContent, chipKind } from "./chip-picture";

const node = (type: string, data: Record<string, unknown> = {}): Node => ({ id: "n", type, position: { x: 0, y: 0 }, data });

describe("chip picture", () => {
  it("picks a kind per pane type", () => {
    expect(chipKind(node("browser"))).toBe("web");
    expect(chipKind(node("note"))).toBe("note");
    expect(chipKind(node("terminal"))).toBe("terminal");
    expect(chipKind(node("agent"))).toBe("terminal");
  });

  it("a web chip shows the page title and host, not the pane text", () => {
    const c = chipContent(node("browser", { pageTitle: "Orbit docs", url: "https://docs.example.com/a" }), { label: "Browser", lines: ["x"] });
    expect(c).toEqual({ kind: "web", heading: "Orbit docs", lines: ["docs.example.com"] });
  });

  it("a note chip makes its first line the heading", () => {
    const c = chipContent(node("note"), { label: "Plan", lines: ["", "Plan for today", "Ship it", ""] });
    expect(c).toEqual({ kind: "note", heading: "Plan for today", lines: ["Ship it"] });
  });

  it("a terminal chip keeps its lines, blank ones out", () => {
    const c = chipContent(node("terminal"), { label: "T", lines: ["❯ bun test", "", "✓ 3 passed"] });
    expect(c.lines).toEqual(["❯ bun test", "✓ 3 passed"]);
  });
});
