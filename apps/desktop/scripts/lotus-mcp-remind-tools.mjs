/**
 * LotusBot's reminders (ADR-0072): keep something until a day or until something happens on GitHub,
 * see what is kept, and end it. Lotus owns the rules and the clock
 * (src-tauri/src/automation_host/errand.rs); `lotus-mcp-server.mjs` lists these tools and gives them
 * its own helpers.
 */

const ID = "Its id, from an earlier answer or lotus_remind_list.";

export const REMIND_TOOLS = [
  {
    name: "lotus_remind_set",
    description:
      "Remind the user of something on its day, or tell them once when something happens on GitHub. For a day, Lotus reminds twice by itself: " +
      "the working day before at 16:30 and that morning at 09:00; something today is told at its time. Give `title` with `at` or `waitFor`. " +
      "To change one that is kept, give its `id` with a new `at` or `reminders`. Lotus tells it in LotusBot's chat and keeps it across restarts. " +
      "The chat draws the days, the times and the buttons under your reply, so do not list them again.",
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "In the user's language, short. For a day: what the user does, the verb first (\"Deploy Orbit\"). For waitFor: a name for the item (\"Login PR\").",
        },
        at: { type: "string", description: "The user's local time: YYYY-MM-DDTHH:MM, or YYYY-MM-DD when no time was said. Work the date out from today's date." },
        exact: { type: "boolean", description: "True only when the user named the moment to be reminded (\"remind me Friday at 3\"), not the day of the thing itself. Then Lotus tells it once, at `at`." },
        person: { type: "string", description: "Who asked for it, when it was not the user." },
        lang: { type: "string", enum: ["en", "id"], description: "The language the user writes in (default en)." },
        waitFor: {
          type: "object",
          required: ["ref", "what"],
          description: "Tell the user when this happens, instead of on a day. Lotus stops by itself after 14 days and says so.",
          properties: {
            ref: { type: "string", description: "owner/repo#12, or the GitHub URL. Find it with lotus_github_search first when the user only described it." },
            what: { type: "string", enum: ["merged", "checks", "reply"], description: "merged: the PR is merged. checks: all its checks finished. reply: another person wrote on the PR or issue." },
          },
          additionalProperties: false,
        },
        reminders: {
          type: "object",
          description: "Only when the user asks for other times than the usual two: turn each on or off.",
          properties: {
            dayBefore: { type: "boolean", description: "The working day before, 16:30." },
            morning: { type: "boolean", description: "That morning, 09:00." },
            halfHour: { type: "boolean", description: "30 minutes before." },
          },
          additionalProperties: false,
        },
        id: { type: "string", description: `Change this one instead of keeping a new one. ${ID}` },
      },
      additionalProperties: false,
    },
  },
  {
    name: "lotus_remind_list",
    description:
      "Everything Lotus will remind the user of or waits for: id, title, who asked, the day, the reminder times. Call it when the user asks what you keep, " +
      "and before you set, change or end one that may already be there. The chat draws the list under your reply, so do not repeat it.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "lotus_remind_end",
    description: "End one reminder or wait: the user did it (`done: true`), or no longer wants it.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string", description: ID },
        done: { type: "boolean", description: "True when the user did it; leave out when they only want no reminder." },
      },
      additionalProperties: false,
    },
  },
];

/** The handlers. Lotus checks the arguments, so a wrong one is refused in one place. */
export function remindHandlers({ callLotus, textResult }) {
  const call = (tool) => async (args) => {
    const data = await callLotus("/v1/errands", { tool, args: args ?? {} });
    return textResult(data.body ?? data);
  };
  return Object.fromEntries(REMIND_TOOLS.map(({ name }) => [name, call(name)]));
}
