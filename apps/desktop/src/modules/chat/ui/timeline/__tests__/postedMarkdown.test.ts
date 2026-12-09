import { describe, expect, it } from "vitest";

import { postedMarkdown } from "../TimelineRowView";

describe("postedMarkdown (#385)", () => {
  it("makes a run's bullet lines a Markdown list and leaves other text alone", () => {
    expect(postedMarkdown("Three fruits:\n• Apple\n  • Mango")).toBe("Three fruits:\n- Apple\n  - Mango");
    expect(postedMarkdown("A • B")).toBe("A • B");
  });
});
