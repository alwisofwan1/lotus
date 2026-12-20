import { describe, expect, it } from "vitest";

import type { Automation, AutomationDraft } from "@/modules/automation";
import { ALL_SCOPE, byDay, dayLabel, doneItems, matchesDone, projectOf, scoped, statusLine } from "../dock-automation-model";

const NOW = new Date(2026, 11, 20, 8, 0).getTime();
const DAY = 86_400_000;

const auto = (over: Partial<Automation>): Automation =>
  ({ id: "a", name: "A", enabled: true, triggerKind: "manual", actionKind: "agent_prompt", config: null, slack: null, github: null, schedule: null, prompt: null, createdAtMs: 1, nextRunMs: null, ...over }) as Automation;

const item = (over: Partial<AutomationDraft>): AutomationDraft =>
  ({ id: "d", runId: "r", automationId: "a", kind: "agent_prompt", subject: "S", status: "sent", content: null, slack: null, result: null, sentUrl: null, createdAtMs: NOW, ...over }) as AutomationDraft;

describe("dock-automation-model", () => {
  it("reads an automation's project from its prompt or its review config", () => {
    const prompt = auto({ prompt: { workspaceId: "ws-1" } as Automation["prompt"] });
    const review = auto({ id: "b", actionKind: "pr_review", config: { workspaceId: "ws-2" } as Automation["config"] });
    expect(projectOf(prompt)).toBe("ws-1");
    expect(projectOf(review)).toBe("ws-2");
    expect(projectOf(auto({ id: "c" }))).toBeNull();
    expect(scoped([prompt, review], "ws-2").map((a) => a.id)).toEqual(["b"]);
    expect(scoped([prompt, review], ALL_SCOPE)).toHaveLength(2);
  });

  it("says the count and the soonest next run of the automations that are on", () => {
    expect(statusLine([], NOW)).toBe("0 automations · no run scheduled");
    const soon = new Date(2026, 11, 20, 9, 0).getTime();
    const line = statusLine([auto({ nextRunMs: soon + DAY }), auto({ id: "b", nextRunMs: soon }), auto({ id: "c", enabled: false, nextRunMs: NOW + 1 })], NOW);
    expect(line).toMatch(/^3 automations · next run 0?9[:.]00/);
  });

  it("lists finished work newest first, one row per PR, leaving out a PR that waits again", () => {
    const review = (id: string, number: number, at: number, status = "sent") =>
      item({ id, kind: "pr_review", status: status as AutomationDraft["status"], subject: `acme/web#${number}`, sentAtMs: at, content: { repo: "acme/web", number, comments: [] } as unknown as AutomationDraft["content"] });
    const answered = item({ id: "q", kind: "ask", subject: "Ask", ask: { question: "?", choices: [], actionKind: "x", answer: { choice: "Yes", note: "", answeredAtMs: NOW - 1000, followUpRunId: "f" } } });
    const delivered = item({ id: "res", subject: "Brief", createdAtMs: NOW - 2000, result: { text: "t", dm: "sent", channel: null } });
    const waitingAgain = review("w", 2, NOW, "pending");
    const done = doneItems({ sent: [review("s2", 1, NOW - 500), review("s1", 1, NOW - 9000), review("s3", 2, NOW - 100)], answered: [answered], results: [delivered] }, [waitingAgain]);
    expect(done.map((d) => d.key)).toEqual(["sent:s2", "answered:q", "delivered:res"]);
    expect(done[1].line).toBe("Answered: Yes");
    expect(done[2].line).toBe("Sent to your DM");
  });

  it("groups by day and searches title, line and automation name", () => {
    const done = doneItems({ sent: [], answered: [], results: [item({ id: "1", subject: "Today one", createdAtMs: NOW }), item({ id: "2", subject: "Old one", createdAtMs: NOW - DAY })] }, []);
    expect(byDay(done, NOW).map((g) => g.day)).toEqual(["Today", "Yesterday"]);
    expect(dayLabel(NOW - 3 * DAY, NOW)).not.toMatch(/Today|Yesterday/);
    expect(matchesDone(done[0], "today")).toBe(true);
    expect(matchesDone(done[0], "digest", "Weekly digest")).toBe(true);
    expect(matchesDone(done[0], "nope")).toBe(false);
  });
});
