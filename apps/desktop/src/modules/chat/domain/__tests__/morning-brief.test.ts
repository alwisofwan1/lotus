import { describe, expect, it } from "vitest";
import { briefSides, briefWeekday, coverPalette, morningBriefSchema, roman, startItem } from "../morning-brief";
import { threadEventSchema } from "../thread-event";
import { applyThreadEvents, emptyThreadState } from "../thread-state";
import { buildTimelineRows } from "../timeline";

import { AT, BRIEF } from "./morning-brief.fixture";

describe("the morning brief (#388)", () => {
  it("parses what Rust writes, and names the day and the sides", () => {
    expect(morningBriefSchema.parse(BRIEF)).toEqual(BRIEF);
    expect(briefWeekday(AT)).toBe("Wednesday");
    expect(briefSides(AT)).toEqual({ date: "09 DEC 2026", time: "08:00 AM" });
    expect(briefSides(new Date(2026, 11, 9, 13, 5).getTime()).time).toBe("01:05 PM");
  });

  it("starts with the brief's pick, else the first new item", () => {
    expect(startItem(BRIEF)?.key).toBe("pr:acme/acme-web#412");
    expect(startItem({ ...BRIEF, start: { key: "gone", why: "" } })?.key).toBe("pr:acme/acme-web#412");
    expect(startItem({ ...BRIEF, items: [] })).toBeNull();
  });

  it("paints the same cover for the same day and another for the next", () => {
    expect(coverPalette(AT)).toEqual(coverPalette(AT + 3_600_000));
    expect(coverPalette(AT)).not.toEqual(coverPalette(AT + 86_400_000));
    for (const blot of coverPalette(AT).blots) expect(blot.light).toBeGreaterThanOrEqual(58);
  });

  it("numbers the rest in small Roman numerals", () => {
    expect([2, 3, 4, 9, 12].map(roman)).toEqual(["ii", "iii", "iv", "ix", "xii"]);
  });

  it("rides on a posted event into the timeline row; a brief that does not parse falls back to the text", () => {
    const event = { type: "thread/posted", from: { kind: "automation", id: "a", name: "Morning summary", runId: "r" }, text: "Two reviews wait.", cut: false };
    const good = threadEventSchema.parse({ ...event, brief: BRIEF });
    const bad = threadEventSchema.parse({ ...event, brief: { version: 9 } });
    expect(bad.type === "thread/posted" && bad.brief).toBeUndefined();
    const state = applyThreadEvents(emptyThreadState("t"), [{ threadId: "t", seq: 1, at: AT, event: good }]);
    const row = buildTimelineRows(state)[0];
    expect(row).toMatchObject({ kind: "posted", text: "Two reviews wait.", brief: { lead: BRIEF.lead } });
  });
});
