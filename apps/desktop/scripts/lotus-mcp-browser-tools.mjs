/**
 * Browser tools for an agent in a Chat or a Code pane that have no Canvas twin and look or do more:
 * `lotus_browser_tabs`, `lotus_browser_screenshot`, `lotus_browser_run` (several steps in one call) and
 * `lotus_browser_inspect` (how one element looks). `lotus-mcp-server.mjs` lists them and gives them its own helpers.
 */

const STEP_TYPES = ["click", "type", "fill_form", "select_option", "press_key", "scroll", "hover", "wait_for"];
const MAX_STEPS = 20;

const LABEL = "The control's visible name, when you have no ref for it yet (a menu item that shows after a click). It must match one control only.";

const TABS_ACTIONS = ["list", "new", "select", "close"];

export const BROWSER_HANDS_TOOLS = [
  {
    name: "lotus_browser_tabs",
    description:
      "Manage the tabs of the Lotus browser next to your Chat or Code pane, the human's too. `list`: every tab with its id, title, URL, " +
      "`owner` (`human`, `you`, `another agent`), whether it is on screen, and whether it is asleep. `new`: open a new tab for the human, with " +
      "`url`, and show it (\"open YouTube in a new tab\"); with `background: true` they stay on the tab they look at. `select`: show the tab " +
      "`target` (\"go to tab 2\"). `close`: close `target`, or all of `targets`; the human gets an Undo. Close or change a tab of the human's only when " +
      "they ask. For your own work use lotus_browser_navigate: it opens in your own tab. Then name a tab as `target` in any other lotus_browser_* tool to work in it.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: TABS_ACTIONS },
        url: { type: "string", description: "new: the address to open there. Without it the tab is empty." },
        background: { type: "boolean", description: "new: leave the human on the tab they look at." },
        target: { type: "string", description: "select, close: the tab's id, from `list`." },
        targets: { type: "array", items: { type: "string" }, description: "close: several ids at once." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "lotus_browser_run",
    description:
      "Do several steps in the Lotus browser next to your Chat or Code pane in one call, in order: click, type, fill_form, select_option, " +
      "press_key, scroll, hover, wait_for. It stops at the first step that fails and says which one. Prefer it to single calls when you " +
      "already know the next steps (fill a form, submit, wait for a text). Refs from your last snapshot stay good for every step until " +
      "the page itself moves; name what appears later by `label`. The human is still asked for each password, payment or file step. " +
      "Returns what each step did and one fresh snapshot, wrapped in UNTRUSTED WEB CONTENT markers.",
    inputSchema: {
      type: "object",
      required: ["steps"],
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: MAX_STEPS,
          items: {
            type: "object",
            required: ["type"],
            properties: {
              type: { type: "string", enum: STEP_TYPES },
              ref: { type: "string", description: "Element ref from the last snapshot, e.g. e5." },
              label: { type: "string", description: LABEL },
              text: { type: "string", description: "type: the text. wait_for: the text to wait for. hover: visible text, without ref or label." },
              submit: { type: "boolean", description: "type: press Enter after." },
              fields: {
                type: "array",
                description: "fill_form: each { ref or label, value }.",
                items: {
                  type: "object",
                  required: ["value"],
                  properties: { ref: { type: "string" }, label: { type: "string" }, value: { type: "string" } },
                  additionalProperties: false,
                },
              },
              values: { type: "array", items: { type: "string" }, description: "select_option: values or labels." },
              key: { type: "string", description: "press_key: e.g. Enter, Escape, Tab, Shift+Tab, Meta+a." },
              direction: { type: "string", enum: ["up", "down", "left", "right"] },
              amount: { type: "number", description: "scroll: pixels." },
              textGone: { type: "string", description: "wait_for: the text to wait to disappear." },
              timeout: { type: "number", description: "wait_for: seconds at most (default 10, max 30)." },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "lotus_browser_screenshot",
    description:
      "See the page in the Lotus browser next to your Chat or Code pane as a picture: the whole view, or one element by its `ref` " +
      "from lotus_browser_snapshot. Use it when how the page LOOKS matters — layout, spacing, colours, overlap, an image or a chart — " +
      "which a snapshot (text only) cannot show. Returns the image and the file path; the human sees it in the chat too. " +
      "Take a snapshot for text and refs; it is cheaper.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", description: "One element, e.g. e12, from the last snapshot. Leave out for the whole view." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "lotus_browser_inspect",
    description:
      "How an element in the Lotus browser next to your Chat or Code pane is drawn: its box in pixels, main CSS values, text contrast, " +
      "content that overflows, whether a click reaches it, and the React components that made it (development builds). Name it by `ref`, " +
      "by visible `label`, or by CSS `selector` (the first 5 that match; use it for a heading or a card, which have no ref). " +
      "Use it to check spacing, size and colour exactly; use lotus_browser_screenshot to see it.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", description: "Element ref from a snapshot, e.g. e7." },
        label: { type: "string", description: "The control's visible name." },
        selector: { type: "string", description: "CSS selector, e.g. .card h2." },
        styles: { type: "array", items: { type: "string" }, description: "More CSS properties to read, e.g. [\"grid-area\", \"--accent\"]." },
      },
      additionalProperties: false,
    },
  },
];

const said = (value) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** A step with only what the tool takes, so a wrong one fails here and not halfway through. */
function cleanStep(step, i) {
  const at = `steps[${i}]`;
  if (!step || !STEP_TYPES.includes(step.type)) throw new Error(`${at}.type must be one of: ${STEP_TYPES.join(", ")}`);
  const named = said(step.ref) || said(step.label);
  if (["click", "type", "select_option"].includes(step.type) && !named) throw new Error(`${at} (${step.type}) needs a ref or a label`);
  if (step.type === "type" && typeof step.text !== "string") throw new Error(`${at} (type) needs text`);
  if (step.type === "press_key" && !(typeof step.key === "string" && step.key)) throw new Error(`${at} (press_key) needs key`);
  if (step.type === "select_option" && !(Array.isArray(step.values) && step.values.length)) throw new Error(`${at} (select_option) needs values`);
  if (step.type === "hover" && !named && !said(step.text)) throw new Error(`${at} (hover) needs a ref, a label or text`);
  if (step.type === "fill_form") {
    const good = Array.isArray(step.fields) && step.fields.length && step.fields.every((f) => f && (said(f.ref) || said(f.label)) && typeof f.value === "string");
    if (!good) throw new Error(`${at} (fill_form) needs fields, each { ref or label, value }`);
  }
  return step;
}

/** The handlers, on the sidecar's own `act` and `read` calls. */
export function browserHandsHandlers({ callLotus, body, read, untrusted }) {
  return {
    async lotus_browser_tabs(args) {
      const action = said(args?.action);
      if (!TABS_ACTIONS.includes(action)) throw new Error(`action must be one of ${TABS_ACTIONS.join(", ")}`);
      const tabs = [args.target, ...(Array.isArray(args.targets) ? args.targets : [])].map(said).filter(Boolean);
      if (action === "select" && tabs.length !== 1) throw new Error("select needs one target, an id from action \"list\".");
      if (action === "close" && !tabs.length) throw new Error("close needs target or targets, ids from action \"list\".");
      const step = { action };
      if (action === "select" || action === "close") step.tabs = [...new Set(tabs)];
      if (action === "new" && said(args.url)) step.url = said(args.url);
      if (action === "new" && args.background === true) step.background = true;
      // Titles are a page's own words.
      return untrusted(await callLotus("/v1/browser/tabs", body({}, step)));
    },
    async lotus_browser_run(args) {
      if (!Array.isArray(args?.steps) || !args.steps.length || args.steps.length > MAX_STEPS) throw new Error(`steps must hold 1 to ${MAX_STEPS} steps`);
      return untrusted(await callLotus("/v1/browser/act", body(args, { steps: args.steps.map(cleanStep) })));
    },
    async lotus_browser_inspect(args) {
      const element = {};
      for (const key of ["ref", "label", "selector"]) if (said(args?.[key])) element[key] = said(args[key]);
      if (Object.keys(element).length !== 1) throw new Error("Give one of ref, label or selector.");
      if (Array.isArray(args.styles)) element.styles = args.styles.filter((name) => typeof name === "string");
      return untrusted(await read(args, "inspect", { element }));
    },
  };
}
