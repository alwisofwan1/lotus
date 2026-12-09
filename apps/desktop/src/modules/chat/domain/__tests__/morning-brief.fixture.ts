import type { MorningBrief } from "../morning-brief";

export const AT = new Date(2026, 11, 9, 8, 0).getTime(); // a Wednesday, 08:00 local

export const BRIEF: MorningBrief = {
  version: 1,
  at: AT,
  lead: "Two reviews wait; start with the oldest.",
  start: { key: "pr:acme/acme-web#412", why: "Open 2 days, dev-two is blocked on it." },
  items: [
    { key: "pr:acme/acme-web#412", section: "review", label: "acme/acme-web#412", title: "Fix login", detail: "by dev-two, opened 2 days ago", since_ms: AT - 48 * 3_600_000, open: { kind: "url", target: "https://github.com/acme/acme-web/pull/412" }, new: true, again: false },
    { key: "chat:t1@5", section: "waiting", label: "Orbit", title: "Ship the migration", detail: "waits for your answer, in orbit", since_ms: AT - 40 * 60_000, open: { kind: "thread", target: "t1" }, new: true, again: false },
    { key: "task:k1", section: "in_review", label: "Task #390", title: "GitHub read tools", detail: "in review, ready for your check", since_ms: AT - 20 * 3_600_000, open: { kind: "task", target: "k1", workspace: "w1" }, new: false, again: false },
  ],
  more: [],
  newCount: 2,
  againCount: 0,
  failed: [],
};

