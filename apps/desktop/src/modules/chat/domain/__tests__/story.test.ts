import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fieldTime, remindTimes, sayTime, timeTitle } from "../story/remind";
import { clock, firstSignal, personHue, railState, splitAtPerson } from "../story/shape";
import { storySchema, type ReplyChoice } from "../story/story";
import { wordsFor } from "../story/words";
import { threadEventSchema } from "../thread-event";

const FIXTURE = JSON.parse(readFileSync(path.resolve(process.cwd(), "src-tauri/crates/lotus-automation/tests/fixtures/story.json"), "utf8"));

const posted = (story: unknown) =>
  threadEventSchema.parse({ type: "thread/posted", from: { kind: "automation", id: "a", name: "LotusBot watch", runId: "r" }, text: "Rina asks.", cut: false, story });

const choice = (patch: Partial<ReplyChoice> = {}): ReplyChoice => ({ label: "", casual: "", formal: "", mark: "", atMs: null, declines: false, ...patch });

describe("the story contract with Rust (ADR-0072)", () => {
  it("reads every block of the file Rust writes, and drops nothing", () => {
    const story = storySchema.parse(FIXTURE);
    expect(story.parts.flatMap((p) => p.blocks.map((b) => b.type))).toEqual(FIXTURE.parts.flatMap((p: { blocks: { type: string }[] }) => p.blocks.map((b) => b.type)));
    expect(new Set(story.parts.flatMap((p) => p.blocks.map((b) => b.type)))).toEqual(new Set(["deadline", "reply", "slots", "task", "cheer"]));
    expect(firstSignal(story)?.person).toBe("Rina");
  });

  it("keeps the words of a part whose tool this build does not know", () => {
    const newer = structuredClone(FIXTURE);
    newer.parts[0].blocks.push({ type: "hologram", spin: 3 });
    const story = storySchema.parse(newer);
    expect(story.parts[0].text).toBe(FIXTURE.parts[0].text);
    expect(story.parts[0].blocks).toHaveLength(FIXTURE.parts[0].blocks.length);
  });

  it("falls back to the text for a story of another version", () => {
    expect(posted(FIXTURE)).toHaveProperty("story.version", 1);
    const event = posted({ ...FIXTURE, version: 2 });
    expect(event).toMatchObject({ text: "Rina asks." });
    expect("story" in event && event.story).toBeFalsy();
  });
});

describe("when to be reminded", () => {
  const words = wordsFor("id");
  // Wednesday 23 December 2026, 14:05 here.
  const now = new Date(2026, 11, 23, 14, 5).getTime();
  const at = (hour: number, minute = 0) => new Date(2026, 11, 23, hour, minute).getTime();
  const offer = (dueMs: number | null, again = false, from = now) =>
    remindTimes({ now: from, dueMs, person: "Rina", again, words }).map((t) => `${timeTitle(t.at, words, from)} · ${t.note}`);

  it("offers times that fit the deadline and the hour", () => {
    expect(offer(at(15))).toEqual(["14:30 · sebelum batas Rina", "15:05 · 1 jam lagi"]);
    expect(offer(null)).toEqual(["15:05 · 1 jam lagi", "16:30 · sore ini", "Besok 09:00 · mulai kerja"]);
    // Too close for half an hour, then too close for anything before it.
    expect(offer(at(14, 25))[0]).toBe("14:15 · sebelum batas Rina");
    expect(offer(at(14, 15))).toEqual(["15:05 · 1 jam lagi"]);
  });

  it("offers a little more time after a reminder, and never a time before now", () => {
    expect(offer(at(15), true, at(14, 30))).toEqual(["14:40 · 10 menit lagi", "14:50 · sebelum batas Rina"]);
    expect(offer(at(14), true)).toEqual(["14:15 · 10 menit lagi", "15:05 · 1 jam lagi", "Besok 09:00 · mulai kerja"]);
    const friday = new Date(2026, 11, 25, 17).getTime();
    expect(offer(null, false, friday)).toEqual(["18:00 · 1 jam lagi", "Senin 09:00 · mulai kerja"]);
  });

  it("says a time as a person does, and fills a field in local time", () => {
    expect(sayTime(at(14, 30), words, now)).toBe("jam 14:30");
    expect(sayTime(now + 86_400_000, words, now)).toBe("besok 14:05");
    expect(sayTime(now + 30 * 86_400_000, words, now)).toMatch(/22 Jan.* 14[.:]05$/);
    expect(fieldTime(now)).toBe("2026-12-23T14:05");
  });
});

describe("story shapes", () => {
  it("finds the person in the words, whole names only", () => {
    expect(splitAtPerson("Rina minta kamu cek.", "Rina Example")).toEqual({ before: "", name: "Rina", after: " minta kamu cek." });
    expect(splitAtPerson("Karina asks.", "Rina")).toBeNull();
    expect(splitAtPerson("Ask (A.B) now", "A.B")?.after).toBe(") now");
  });

  it("places an answer between the message and its deadline", () => {
    expect(railState(0, 100, choice({ atMs: 50 }), 10)).toEqual({ percent: 50, tone: "going" });
    expect(railState(0, 100, choice(), 1)).toEqual({ percent: 8, tone: "going" });
    expect(railState(0, 100, choice({ declines: true }), 50).tone).toBe("declined");
    expect(railState(0, 100, null, 200).tone).toBe("passed");
  });

  it("names the day only when it is another day, and gives a person one colour", () => {
    const noon = new Date(2026, 11, 23, 12, 5).getTime();
    expect(clock(noon, "en-GB", noon)).toBe("12:05");
    expect(clock(noon, "en-GB", noon + 86_400_000)).toMatch(/23 Dec.* 12:05$/);
    expect(personHue("Rina")).toBe(personHue("Rina"));
  });
});
