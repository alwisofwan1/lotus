import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { errandSchema, laterDays, touchedErrands, week, type Errand } from "../errand";
import { dayName, draftTo, errandWords, inside, nudgeName } from "../words";
import { storyBlockSchema } from "../../story/story";

const RAW = JSON.parse(readFileSync(path.resolve(process.cwd(), "src-tauri/crates/lotus-automation/tests/fixtures/errand.json"), "utf8"));
const at = (day: number, hour = 0, minute = 0, month = 11) => new Date(2026, month, day, hour, minute).getTime();
const THURSDAY = at(24, 10, 12);
/** Tuesday 29 December, 14:00, in the zone the test runs in. */
const deploy: Errand = {
  ...errandSchema.parse(RAW.day),
  occasion: { type: "day", atMs: at(29, 14), allDay: false },
  nudges: [
    { kind: "day_before", atMs: at(28, 16, 30), state: "waiting" },
    { kind: "morning", atMs: at(29, 9), state: "waiting" },
    { kind: "half_hour", atMs: at(29, 13, 30), state: "off" },
  ],
};
const id = errandWords("id");

describe("an errand", () => {
  it("reads what Rust writes", () => {
    expect(errandSchema.parse(RAW.day)).toMatchObject({ person: "Andi", personLang: "en", state: "open" });
    expect(errandSchema.parse(RAW.event).occasion).toMatchObject({ happening: "merged", target: "acme/acme-web#412" });
    for (const block of RAW.blocks) expect(storyBlockSchema.safeParse(block).success).toBe(true);
  });

  it("shows seven days with its own among them, and where LotusBot speaks up", () => {
    const days = week(deploy, THURSDAY);
    expect(days.map((d) => new Date(d.at).getDate())).toEqual([24, 25, 26, 27, 28, 29, 30]);
    expect(days.filter((d) => d.today || d.big || d.weekend).map((d) => new Date(d.at).getDate())).toEqual([24, 26, 27, 29]);
    expect(days.map((d) => d.nudge)).toEqual([null, null, null, null, at(28, 16, 30), at(29, 9), null]);
    // Farther away, the strip starts later and today is no longer on it.
    const far = week({ ...deploy, occasion: { type: "day", atMs: at(8, 14, 0, 12), allDay: false } }, THURSDAY);
    expect(far.map((d) => new Date(d.at).getDate())).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(week(deploy, at(30, 8))).toEqual([]);
    expect(week({ ...deploy, state: "cancelled" }, THURSDAY).some((d) => d.nudge)).toBe(false);
  });

  it("offers the next two working days, never a day that passed", () => {
    expect(laterDays({ atMs: at(24, 14), allDay: false }, THURSDAY)).toEqual([at(25, 14), at(28, 14)]);
    expect(laterDays({ atMs: at(22, 14), allDay: false }, THURSDAY)).toEqual([at(25, 14), at(28, 14)]);
  });

  it("names its times, with the weekday when a weekend lies between", () => {
    const day = { atMs: at(28, 14), allDay: false };
    expect(nudgeName({ kind: "day_before", atMs: at(25, 16, 30), state: "waiting" }, day, id, THURSDAY)).toBe("Jumat, 16:30");
    expect(nudgeName(deploy.nudges[0], { atMs: at(29, 14), allDay: false }, id, THURSDAY)).toBe("Sehari sebelumnya, 16:30");
    expect(dayName(at(24, 16), id, THURSDAY)).toBe("hari ini");
    expect(dayName(at(31), id, THURSDAY)).toMatch(/31/);
  });

  it("writes to the person in the language they write in", () => {
    const day = { atMs: at(29, 14), allDay: false };
    expect(draftTo(deploy, day, "move", THURSDAY)).toBe("Hi Andi, can we move this to Tuesday at 14:00: deploy Orbit?");
    expect(draftTo({ ...deploy, personLang: "id" }, { ...day, allDay: true }, "today", at(29, 9))).toBe("Halo Andi, deploy Orbit tetap hari ini ya.");
    expect([inside("Deploy Orbit"), inside("QA export"), inside("A")]).toEqual(["deploy Orbit", "QA export", "a"]);
  });
});

describe("the reminders a turn touched", () => {
  const answer = (...ids: string[]) => JSON.stringify({ errands: ids.map((one) => ({ id: one, title: 'say "id":"no"' })) });
  it("are those it set or ended, whatever the provider calls the tool", () => {
    const list = { name: "mcp__lotus__lotus_remind_list", output: `<untrusted-content source="x">\n${answer("a", "b")}\n</untrusted-content>` };
    expect(touchedErrands([list])).toEqual({ ids: ["a", "b"], list: true });
    expect(touchedErrands([list, { name: "lotus.lotus_remind_set", output: answer("run/slack:1") }])).toEqual({ ids: ["run/slack:1"], list: false });
  });
  it("are none when a call failed or nothing was kept", () => {
    expect(touchedErrands([{ name: "mcp__lotus__lotus_remind_set", output: "give a title" }, { name: "Read", output: answer("a") }])).toBeNull();
    expect(touchedErrands([{ name: "mcp__lotus__lotus_remind_list", output: null }])).toBeNull();
  });
});
