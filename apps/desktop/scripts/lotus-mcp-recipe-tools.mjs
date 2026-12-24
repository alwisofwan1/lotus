/**
 * The user's ways of working (ADR-0074): an agent drafts one, the user's click saves it, and any
 * agent follows it later. Lotus owns the rules (src-tauri/src/automation_host/recipe.rs);
 * `lotus-mcp-server.mjs` lists these tools and gives them its own helpers.
 */

const STEPS = {
  type: "array",
  description: "In order, 1 to 20. All of them, also when you change one.",
  items: {
    type: "object",
    required: ["text"],
    properties: {
      text: { type: "string", description: "One action, the verb first, short, in the user's language. Never a password, a token or a key." },
      ask: { type: "boolean", description: "True when it must wait for the user's yes each time: it sends, publishes, deploys, deletes or pays, or the user asked for it." },
    },
    additionalProperties: false,
  },
};

export const RECIPE_TOOLS = [
  {
    name: "lotus_recipe_propose",
    description:
      "Show the user a way of working as steps they can read, correct and save with one click. Use it when the user teaches you how they do something (\"remember how I deploy\"), " +
      "or corrects one that is saved (give its `id` and all its steps). It is only a draft: it is saved when the user clicks Save, never by you. " +
      "The chat draws the card under your reply, so do not list the steps again.",
    inputSchema: {
      type: "object",
      required: ["steps"],
      properties: {
        title: { type: "string", description: "A short name in the user's language (\"Deploy Orbit\"). Needed for a new one." },
        when: { type: "string", description: "What the user will say to start it, 2 to 5 words (\"prepare the deploy\"). Needed for a new one." },
        steps: STEPS,
        id: { type: "string", description: "A saved one to change (from lotus_recipe_list), or your own draft that is not saved yet, to correct it." },
        from: { type: "string", description: "Whose steps these are, when they come from another person's message or document and not from the user." },
        offer: { type: "boolean", description: "True when the user did not ask for it and you offer it yourself. Lotus then asks them first, and only once." },
        lang: { type: "string", enum: ["en", "id"], description: "The language the user writes in (default en)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "lotus_recipe_list",
    description:
      "The ways of working the user taught: id, title, what they say to start it, the steps. Call it before you do a job of several steps that they may have taught, " +
      "and when they ask what you can do their way. The chat draws the list under your reply, so do not repeat it.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "lotus_recipe_start",
    description: "Begin a saved way of working. Gives the `run` and its numbered steps. The chat shows the user each step live. Then do the steps in order and report each with lotus_recipe_step.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: { id: { type: "string", description: "Its id, from lotus_recipe_list or from its skill." } },
      additionalProperties: false,
    },
  },
  {
    name: "lotus_recipe_step",
    description:
      "Say what came of a step. After `done` or `skipped`, the next step shows as under way by itself. Before a step with `ask: true`, record `ask`, say in one sentence what will happen, and end your turn: " +
      "the user's click or yes starts it. Leave that out only when the tool you will call shows its own Lotus approval card. After `failed`, stop and tell the user.",
    inputSchema: {
      type: "object",
      required: ["run", "step", "state"],
      properties: {
        run: { type: "string", description: "From lotus_recipe_start." },
        step: { type: "integer", minimum: 1, description: "Its number." },
        state: { type: "string", enum: ["doing", "ask", "done", "failed", "skipped"] },
        note: { type: "string", description: "What came of it, under 100 characters (\"Green. 212 tests pass.\"). Only what you really saw." },
        go: { type: "string", description: "With `ask`: the words on the button, 1 to 4 (\"Deploy now\")." },
      },
      additionalProperties: false,
    },
  },
];

/** The handlers. Lotus checks the arguments, so a wrong one is refused in one place. */
export function recipeHandlers({ callLotus, textResult, env = process.env }) {
  const call = (tool) => async (args) => {
    const data = await callLotus("/v1/recipes", { tool, args: args ?? {}, caller: env.LOTUS_CHAT_THREAD_ID ?? null });
    return textResult(data.body ?? data);
  };
  return Object.fromEntries(RECIPE_TOOLS.map(({ name }) => [name, call(name)]));
}
