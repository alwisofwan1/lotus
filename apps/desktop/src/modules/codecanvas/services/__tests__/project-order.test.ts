import { describe, expect, it } from "vitest";
import type { CodeCanvasProjectMeta } from "@/lib/tauri/codecanvas";
import type { ProjectActivity } from "../project-activity";
import { orderProjects, shortAge, stampProjectSwitch } from "../project-order";

const DAY = 24 * 60 * 60_000;
const NOW = 400 * DAY;
const proj = (id: string, lastOpenedAt: number, updatedAt = 0): CodeCanvasProjectMeta =>
  ({ id, rootDir: `/work/${id}`, alias: null, position: 0, updatedAt, lastOpenedAt });
const agent = [{ nodeId: "n", name: "Nia" }];
const activity = (part: Partial<ProjectActivity>): ProjectActivity => ({ needsYou: [], finished: [], working: [], agents: agent, ...part });

describe("project order", () => {
  it("is needs you, finished, working, then last used; old and quiet apart", () => {
    const projects = [
      proj("old", NOW - 40 * DAY), proj("old-but-working", NOW - 90 * DAY), proj("yesterday", NOW - DAY),
      proj("saved-today", NOW - 50 * DAY, NOW - 1), proj("done", NOW - 2 * DAY), proj("asks", NOW - 3 * DAY), proj("no-stamp", 0),
    ];
    const activities = new Map([
      ["old-but-working", activity({ working: agent })], ["done", activity({ finished: agent, working: agent })], ["asks", activity({ needsYou: agent })],
      ["yesterday", activity({})],
    ]);
    expect(orderProjects(projects, activities, NOW)).toEqual({
      live: ["asks", "done", "old-but-working"], recent: ["saved-today", "yesterday", "no-stamp"], older: ["old"],
    });
  });

  it("stamps both sides of a switch", () => {
    const [a, b, c] = stampProjectSwitch([proj("a", 1), proj("b", 1), proj("c", 1)], "a", "b", 9);
    expect([a.updatedAt, b.lastOpenedAt, c]).toEqual([9, 9, proj("c", 1)]);
  });

  it("prints a short age", () => {
    const ages = [0, 5 * 60_000, 3 * 60 * 60_000, 6 * DAY, 95 * DAY, 399 * DAY].map((ago) => shortAge(NOW - ago, NOW));
    expect(ages).toEqual(["now", "5m", "3h", "6d", "3mo", "1y"]);
    expect(shortAge(0, NOW)).toBe("");
  });
});
