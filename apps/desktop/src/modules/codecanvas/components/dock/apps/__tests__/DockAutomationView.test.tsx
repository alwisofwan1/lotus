import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Automation, AutomationClient, AutomationDraft, AutomationRun } from "@/modules/automation";
import { DockAutomationView, type DockAutomationViewProps } from "../DockAutomationView";

vi.mock("@/lib/link-router", () => ({ openLink: vi.fn(async () => {}) }));

const NOW = Date.now();
const HOUR = 3_600_000;

const reviewer: Automation = {
  id: "a1",
  name: "Review orbit PRs",
  enabled: true,
  triggerKind: "manual",
  actionKind: "pr_review",
  config: { account: "acme-dev-01", presetId: "preset_dana", repos: ["acme/orbit-app"], instructions: "", workspaceId: "ws-orbit" },
  slack: null,
  github: null,
  schedule: null,
  prompt: null,
  createdAtMs: 1,
  nextRunMs: null,
} as Automation;

const brief: Automation = {
  id: "a2",
  name: "Morning brief",
  enabled: true,
  triggerKind: "schedule",
  actionKind: "agent_prompt",
  config: null,
  slack: null,
  github: null,
  schedule: { cron: "0 9 * * 1,2,3,4,5", timezone: "Asia/Jakarta" },
  prompt: { prompt: "Summarize the PRs.", presetId: "preset_dana", account: null, repos: [], reviewerTeam: null, tools: [], includeReviewRequests: false, dmSelf: true, slackChannel: null, workspaceId: "ws-lotus" },
  createdAtMs: 2,
  nextRunMs: NOW + 2 * HOUR,
} as Automation;

const off: Automation = { ...brief, id: "a3", name: "Weekly digest", enabled: false, nextRunMs: null };

const draft: AutomationDraft = {
  id: "d1",
  runId: "r1",
  automationId: "a1",
  kind: "pr_review",
  subject: "acme/orbit-app#42",
  status: "pending",
  content: {
    repo: "acme/orbit-app",
    number: 42,
    url: "https://github.com/acme/orbit-app/pull/42",
    headSha: "abc1234def",
    summary: "One risky line.",
    coverage: "complete",
    comments: [{ path: "src/app.ts", line: 11, severity: "blocker", body: "eval on user input." }],
    droppedComments: 0,
    reply: { verdict: "changes-needed", points: [] },
  },
  slack: null,
  result: null,
  sentUrl: null,
  createdAtMs: NOW - 5 * 60_000,
};

const ask: AutomationDraft = {
  ...draft,
  id: "ask1",
  runId: "r3",
  automationId: "a2",
  kind: "ask",
  subject: "Morning brief",
  content: null,
  ask: { question: "Post the brief to the team channel?", choices: ["Approve", "Skip"], actionKind: "agent_prompt" },
  createdAtMs: NOW - 60_000,
};

const sent: AutomationDraft = { ...draft, id: "d0", subject: "acme/orbit-app#40", status: "sent", content: { ...draft.content!, number: 40 }, sentAtMs: NOW - 10 * 60_000 };

function fakeClient(over: Partial<AutomationClient> = {}): AutomationClient {
  const base: Partial<AutomationClient> = {
    list: vi.fn(async () => [reviewer, brief, off]),
    drafts: vi.fn(async () => [draft, ask]),
    runs: vi.fn(async (): Promise<AutomationRun[]> => []),
    presets: vi.fn(async () => [{ id: "preset_dana", name: "Dana", agent: "claude", supported: true }]),
    ghAccounts: vi.fn(async () => []),
    slackStatus: vi.fn(async () => ({ state: "not_set_up", detail: null, userId: null, team: null })),
    results: vi.fn(async () => []),
    sentReviews: vi.fn(async () => [sent]),
    answeredAsks: vi.fn(async () => []),
    answerAsk: vi.fn(async () => "r-follow"),
    discardDraft: vi.fn(async () => undefined),
    setEnabled: vi.fn(async (id: string, enabled: boolean) => ({ ...reviewer, id, enabled })),
    runConversation: vi.fn(async () => ({ runId: "r1", running: false, canReply: true, whyNot: null, entries: [] })),
    runSteps: vi.fn(async () => []),
    onRunStep: vi.fn(() => () => undefined),
    slackPreview: vi.fn(async () => ({ text: null, waiting: 0 })),
    slackChannels: vi.fn(async () => []),
    slackUserNames: vi.fn(async () => ({})),
    ...over,
  };
  // Anything a card reads that this test does not care about resolves to nothing.
  return new Proxy(base, { get: (target, key: string) => target[key as keyof AutomationClient] ?? (key === "outbox" || key === "onOutbox" || key.startsWith("build") ? undefined : vi.fn(async () => null)) }) as AutomationClient;
}

const projects = [
  { id: "ws-orbit", name: "orbit" },
  { id: "ws-lotus", name: "Lotus" },
];

function view(client = fakeClient(), over: Partial<DockAutomationViewProps> = {}) {
  const props: DockAutomationViewProps = { client, subscribe: () => () => undefined, projects, ...over };
  return { ...render(<DockAutomationView {...props} />), client, props };
}

const detail = () => screen.getByRole("region", { name: "Automation item" });
/** The frame keeps its detail node mounted and `hidden` while the list shows. */
const detailClosed = () => (document.querySelector(".dock-detail") as HTMLElement).hidden;

describe("DockAutomationView", () => {
  it("has the one frame: title, scope, Today / All / History, New, and a status line with the next run", async () => {
    view();
    expect(screen.getByRole("heading", { level: 2, name: "Automation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /All automations/ })).toHaveAttribute("aria-haspopup", "menu");
    const seg = screen.getByRole("group", { name: "Automation views" });
    expect(within(seg).getAllByRole("button").map((b) => b.textContent)).toEqual(["Today", "All", "History"]);
    expect(screen.getByRole("button", { name: "New" })).toBeInTheDocument();
    expect(await screen.findByText(/^3 automations · next run /)).toBeInTheDocument();
  });

  it("omits the scope when there are no projects", async () => {
    view(fakeClient(), { projects: [] });
    await screen.findByText(/^3 automations/);
    expect(screen.queryByRole("button", { name: /All automations/ })).toBeNull();
  });

  it("lists Needs you first — elsewhere rows, then asks and drafts as cards — then Up next and Done today", async () => {
    const onOpen = vi.fn();
    view(fakeClient(), { waitingElsewhere: [{ id: "agent:x", source: "Agent", title: "Nia", line: "Waiting for your answer", onOpen }] });
    const needs = await screen.findByRole("region", { name: "Needs you" });
    expect(within(needs).getByText("3")).toBeInTheDocument();
    fireEvent.click(within(needs).getByRole("button", { name: /Nia/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(within(needs).getByRole("article", { name: /Morning brief/ })).toHaveTextContent("Post the brief to the team channel?");
    expect(within(needs).getByRole("article", { name: /Review orbit PRs · acme\/orbit-app#42/ })).toHaveTextContent("Changes needed");
    expect(within(screen.getByRole("region", { name: "Up next" })).getByText("Morning brief")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Done today" })).getByText("acme/orbit-app#40")).toBeInTheDocument();
  });

  it("answers an Ask from its card and discards a review from its card, both through the outbox client", async () => {
    const { client } = view();
    const card = await screen.findByRole("article", { name: /Morning brief/ });
    fireEvent.click(within(card).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(client.answerAsk).toHaveBeenCalledWith("ask1", "Approve", ""));
    const review = screen.getByRole("article", { name: /acme\/orbit-app#42/ });
    expect(within(review).queryByRole("button", { name: /Send|Comment/ })).toBeNull();
    fireEvent.click(within(review).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(client.discardDraft).toHaveBeenCalledWith("d1"));
  });

  it("opens a review in the detail with the full card, and Back returns to the list", async () => {
    view();
    const review = await screen.findByRole("article", { name: /acme\/orbit-app#42/ });
    fireEvent.click(within(review).getByRole("button", { name: "Review" }));
    expect(await within(detail()).findByRole("article", { name: "acme/orbit-app#42" })).toHaveAttribute("data-quiet", "true");
    fireEvent.click(within(detail()).getByRole("button", { name: "Open automation" }));
    expect(await within(detail()).findByRole("heading", { level: 1, name: "Review orbit PRs" })).toBeInTheDocument();
    fireEvent.click(within(detail()).getByRole("button", { name: "Automation" }));
    expect(detailClosed()).toBe(true);
  });

  it("goes back to the list when the open item stops waiting (sent elsewhere, or held for Undo)", async () => {
    let listener = () => {};
    const drafts = vi.fn(async () => [draft, ask]);
    const client = fakeClient({ drafts });
    view(client, { subscribe: (fn) => ((listener = fn), () => undefined) });
    fireEvent.click(within(await screen.findByRole("article", { name: /acme\/orbit-app#42/ })).getByRole("button", { name: "Review" }));
    await within(detail()).findByRole("article", { name: "acme/orbit-app#42" });
    drafts.mockImplementation(async () => [ask]);
    await act(async () => listener());
    await waitFor(() => expect(detailClosed()).toBe(true));
  });

  it("opens a notification's Ask, and again for each new request", async () => {
    const { rerender, props } = view(fakeClient(), { openAsk: { id: "ask1", seq: 1 } });
    expect(await within(detail()).findByRole("article", { name: "Morning brief question" })).toBeInTheDocument();
    fireEvent.click(within(detail()).getByRole("button", { name: "Automation" }));
    rerender(<DockAutomationView {...props} openAsk={{ id: "ask1", seq: 2 }} />);
    expect(await within(detail()).findByRole("article", { name: "Morning brief question" })).toBeVisible();
  });

  it("All groups On and Off, keeps each switch in reach, and searches", async () => {
    const { client } = view();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    const on = await screen.findByRole("region", { name: "On" });
    expect(within(on).getByText("1 to review")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Off" })).getByText("Weekly digest")).toBeInTheDocument();
    fireEvent.click(within(on).getByRole("switch", { name: "Turn off Morning brief" }));
    await waitFor(() => expect(client.setEnabled).toHaveBeenCalledWith("a2", false));
    fireEvent.change(screen.getByPlaceholderText("Search automations"), { target: { value: "weekly" } });
    expect(screen.queryByRole("region", { name: "On" })).toBeNull();
    expect(screen.getByText("Weekly digest")).toBeInTheDocument();
  });

  it("opens one automation as its page with the ⋯ menu in the detail bar, not a second back link", async () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(await screen.findByRole("button", { name: /Morning brief/ }));
    expect(await within(detail()).findByRole("heading", { level: 1, name: "Morning brief" })).toBeInTheDocument();
    expect(within(detail()).queryByRole("button", { name: "Back to automations" })).toBeNull();
    const bar = detail().querySelector(".dock-detail-bar") as HTMLElement;
    await waitFor(() => expect(within(bar).getByLabelText("More actions")).toBeInTheDocument());
  });

  it("scopes every list to a project", async () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: /All automations/ }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /orbit/ }));
    expect(screen.getByRole("button", { name: /^orbit/ })).toHaveAttribute("aria-haspopup", "menu");
    const needs = await screen.findByRole("region", { name: "Needs you" });
    expect(within(needs).queryByRole("article", { name: /Morning brief/ })).toBeNull();
    expect(screen.getByText(/^1 automation · no run scheduled/)).toBeInTheDocument();
  });

  it("keeps finished work in History, by day, searchable", async () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    const today = await screen.findByRole("region", { name: "Today" });
    expect(within(today).getByText("acme/orbit-app#40")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Search history"), { target: { value: "nothing like it" } });
    expect(screen.getByText("Nothing matches")).toBeInTheDocument();
  });

  it("New opens the builder in the detail; 1 2 3 switch views", async () => {
    const { container } = view();
    fireEvent.click(screen.getByRole("button", { name: "New" }));
    expect(within(detail()).getByRole("region", { name: "New automation" })).toBeInTheDocument();
    fireEvent.click(within(detail()).getByRole("button", { name: "Automation" }));
    await screen.findByRole("region", { name: "Needs you" });
    fireEvent.keyDown(container.querySelector(".dock-list") as HTMLElement, { key: "3" });
    expect(screen.getByRole("button", { name: "History" })).toHaveAttribute("aria-pressed", "true");
  });
});
