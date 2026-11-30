import { describe, expect, it } from "vitest";

import {
  AnswerError,
  HookPermissions,
  buildPrompt,
  isTuiOnly,
  parseRequest,
  type HookPermissionRequest,
} from "../permission-hold.js";

const bash = (extra: Partial<HookPermissionRequest> = {}): HookPermissionRequest => ({
  toolName: "Bash",
  toolInput: { command: "rm -f x" },
  suggestions: [],
  ...extra,
});

const ruleSuggestion = {
  type: "addRules",
  destination: "localSettings",
  rules: [{ toolName: "Bash", ruleContent: "rm:*" }],
};

describe("parseRequest", () => {
  it("reads the tool, its input, Claude's suggestions and the session", () => {
    const req = parseRequest(JSON.stringify({
      session_id: " s-1 ",
      tool_name: "Bash",
      tool_input: { command: "ls" },
      permission_suggestions: [ruleSuggestion],
    }));
    expect(req).toEqual({ toolName: "Bash", toolInput: { command: "ls" }, suggestions: [ruleSuggestion], sessionId: "s-1" });
  });

  it("refuses a body with no tool, or no JSON at all", () => {
    expect(parseRequest(JSON.stringify({ tool_name: " " }))).toBeUndefined();
    expect(parseRequest("not json")).toBeUndefined();
    expect(parseRequest("[]")).toBeUndefined();
  });
});

const colorQuestion = (multiSelect = false) => [{
  question: "Which color?",
  header: "Color",
  multiSelect,
  options: [{ label: "Red", description: "warm" }, { label: "Green", description: "calm" }],
}];
const ask = (questions: unknown): HookPermissionRequest => ({ toolName: "AskUserQuestion", toolInput: { questions }, suggestions: [] });

describe("isTuiOnly", () => {
  it("holds one single-choice question, and leaves anything more to the screen", () => {
    expect(isTuiOnly(ask(colorQuestion()))).toBe(false);
    expect(isTuiOnly(ask(colorQuestion(true)))).toBe(true);
    expect(isTuiOnly(ask([...colorQuestion(), ...colorQuestion()]))).toBe(true);
    expect(isTuiOnly(ask([]))).toBe(true);
    expect(isTuiOnly(bash())).toBe(false);
  });
});

describe("a held question", () => {
  it("is a question card with the agent's own labels", () => {
    expect(buildPrompt(ask(colorQuestion()))).toEqual({
      question: "Which color?",
      ask: "question",
      options: [
        { key: "1", label: "Red", selected: true },
        { key: "2", label: "Green", selected: false },
      ],
    });
  });

  /** Claude takes the pick only as `updatedInput.answers` beside the questions (probed live on 2.1.332). */
  it("is answered with the label, echoed inside the tool's own input", async () => {
    const store = new HookPermissions();
    const req = ask(colorQuestion());
    const { promise } = store.open("pane-1", buildPrompt(req), [], req.toolInput);
    store.answer("pane-1", "2");
    await expect(promise).resolves.toEqual({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "allow", updatedInput: { questions: colorQuestion(), answers: { "Which color?": "Green" } } },
      },
    });
  });
});

describe("buildPrompt", () => {
  it("titles the card with the tool and its target, and offers allow and deny", () => {
    expect(buildPrompt(bash())).toEqual({
      question: "Bash rm -f x",
      options: [
        { key: "1", label: "Allow once", selected: true },
        { key: "2", label: "Deny", selected: false },
      ],
    });
  });

  it("adds Claude's own don't-ask-again choice in words", () => {
    const prompt = buildPrompt(bash({ suggestions: [ruleSuggestion] }));
    expect(prompt.options.map((o) => o.label)).toEqual([
      "Allow once",
      "Allow, and always allow Bash(rm:*) in this project",
      "Deny",
    ]);
  });

  it("asks by name for a tool with no target, and cuts a long one to one line", () => {
    expect(buildPrompt(bash({ toolName: "WebSearch", toolInput: {} })).question).toBe("Allow WebSearch?");
    expect(buildPrompt(bash({ toolInput: { command: "echo a\necho b" } })).question).toBe("Bash echo a…");
  });
});

describe("HookPermissions", () => {
  it("holds a request until answered, then hands back the hook's decision", async () => {
    const store = new HookPermissions();
    const { promise } = store.open("pane-1", buildPrompt(bash()), []);
    expect(store.isPending("pane-1")).toBe(true);
    expect(store.promptOf("pane-1")?.question).toBe("Bash rm -f x");

    store.answer("pane-1", "1");

    await expect(promise).resolves.toEqual({
      hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
    });
    expect(store.isPending("pane-1")).toBe(false);
  });

  it("denies with the last key and passes the suggestions back for the middle one", async () => {
    const store = new HookPermissions();
    const denied = store.open("pane-1", buildPrompt(bash()), []);
    store.answer("pane-1", "2");
    await expect(denied.promise).resolves.toMatchObject({
      hookSpecificOutput: { decision: { behavior: "deny", message: "The operator denied this in Lotus." } },
    });

    const always = store.open("pane-1", buildPrompt(bash({ suggestions: [ruleSuggestion] })), [ruleSuggestion]);
    store.answer("pane-1", "2");
    await expect(always.promise).resolves.toMatchObject({
      hookSpecificOutput: { decision: { behavior: "allow", updatedPermissions: [ruleSuggestion] } },
    });
  });

  it("refuses a pane with nothing held, and keeps the card open for a key it never printed", () => {
    const store = new HookPermissions();
    expect(() => store.answer("pane-1", "1")).toThrow(AnswerError);
    store.open("pane-1", buildPrompt(bash()), []);
    expect(() => store.answer("pane-1", "7")).toThrow(expect.objectContaining({ kind: "unknown-key" }));
    expect(store.isPending("pane-1")).toBe(true);
  });

  it("closes only the request that is still open", async () => {
    const store = new HookPermissions();
    const first = store.open("pane-1", buildPrompt(bash()), []);
    const second = store.open("pane-1", buildPrompt(bash()), []);

    // A newer request replaced the first: its hook gets "no decision".
    await expect(first.promise).resolves.toBeUndefined();
    expect(store.close("pane-1", first.id)).toBe(false);
    expect(store.close("pane-1", second.id)).toBe(true);
    await expect(second.promise).resolves.toBeUndefined();
    expect(store.isPending("pane-1")).toBe(false);
  });

  /** Claude leaves the hook running when its own dialog is answered from the keyboard (2.1.332). */
  it("dismisses whatever the pane holds, leaving the hook no decision", async () => {
    const store = new HookPermissions();
    expect(store.dismiss("pane-1")).toBe(false);
    const held = store.open("pane-1", buildPrompt(bash()), []);

    expect(store.dismiss("pane-1")).toBe(true);

    await expect(held.promise).resolves.toBeUndefined();
    expect(store.isPending("pane-1")).toBe(false);
  });
});
