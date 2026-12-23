import { describe, expect, it, vi } from "vitest";
import { BROWSER_HANDS_TOOLS, browserHandsHandlers } from "../lotus-mcp-browser-tools.mjs";

function setup() {
  const callLotus = vi.fn(async () => ({ ok: true }));
  const body = (args, extra) => ({ callerChatId: "c1", ...extra, ...(args.target ? { target: args.target } : {}) });
  const read = vi.fn(async () => ({ ok: true }));
  return { callLotus, read, handlers: browserHandsHandlers({ callLotus, body, read, untrusted: (value) => ({ untrusted: value }) }) };
}

describe("lotus_browser_run", () => {
  it("sends all steps in one call, and its answer is page data", async () => {
    const { callLotus, handlers } = setup();
    const steps = [{ type: "type", ref: "e1", text: "Acme" }, { type: "click", label: "Save" }, { type: "wait_for", text: "Saved" }];
    expect(await handlers.lotus_browser_run({ steps, target: "b1" })).toEqual({ untrusted: { ok: true } });
    expect(callLotus.mock.calls).toEqual([["/v1/browser/act", { callerChatId: "c1", steps, target: "b1" }]]);
  });

  it.each([
    [[], /1 to 20/],
    [[{ type: "evaluate" }], /steps\[0\]\.type/],
    [[{ type: "click", ref: "e1" }, { type: "click" }], /steps\[1\] \(click\) needs a ref or a label/],
    [[{ type: "type", ref: "e1" }], /needs text/],
    [[{ type: "press_key" }], /needs key/],
    [[{ type: "fill_form", fields: [{ value: "x" }] }], /needs fields/],
    [[{ type: "select_option", ref: "e1", values: [] }], /needs values/],
  ])("refuses %j before anything runs", async (steps, why) => {
    const { callLotus, handlers } = setup();
    await expect(handlers.lotus_browser_run({ steps })).rejects.toThrow(why);
    expect(callLotus).not.toHaveBeenCalled();
  });
});

describe("lotus_browser_inspect", () => {
  it("names one element, one way", async () => {
    const { read, handlers } = setup();
    await handlers.lotus_browser_inspect({ selector: " .card h2 ", styles: ["float", 3] });
    expect(read.mock.calls[0].slice(1)).toEqual(["inspect", { element: { selector: ".card h2", styles: ["float"] } }]);
    await expect(handlers.lotus_browser_inspect({})).rejects.toThrow(/one of ref, label or selector/);
    await expect(handlers.lotus_browser_inspect({ ref: "e1", label: "Save" })).rejects.toThrow(/one of/);
  });
});

it("every tool here refuses unknown arguments", () => {
  for (const tool of BROWSER_HANDS_TOOLS) expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
});
