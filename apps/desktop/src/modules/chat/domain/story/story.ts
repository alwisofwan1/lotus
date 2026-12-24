import "@/lib/zod-jitless";
import { z } from "zod";
import { nudgeKindSchema } from "../errand/errand";

/**
 * A told story with small tools (ADR-0072): the structured part of a `thread/posted` event,
 * written by Rust (crate lotus-automation › watch/story.rs). Both sides test against the same
 * file, `tests/fixtures/story.json` in that crate.
 *
 * It is data, never code or markup. A block this build does not know is dropped and its words
 * still show, so a newer Lotus can add blocks without breaking an older one.
 */
const emojiSchema = z.enum(["thanks", "thumbs_up", "party", "heart", "eyes", "done"]);

const choiceSchema = z.object({
  label: z.string(),
  casual: z.string(),
  formal: z.string(),
  mark: z.string(),
  atMs: z.number().nullable(),
  declines: z.boolean(),
});

export const storyBlockSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("deadline"), fromMs: z.number(), dueMs: z.number() }),
  z.object({ type: z.literal("reply"), ask: z.string().nullish(), choices: z.array(choiceSchema).min(1) }),
  z.object({ type: z.literal("slots"), options: z.array(z.object({ title: z.string(), note: z.string(), draft: z.string() })).min(1) }),
  z.object({ type: z.literal("task"), title: z.string(), detail: z.string(), tell: z.string() }),
  z.object({ type: z.literal("cheer"), rows: z.array(z.object({ signal: z.string(), text: z.string(), emoji: emojiSchema.nullable() })) }),
  /** What LotusBot keeps until a day. `told`: the story is its reminder, and why now. */
  z.object({ type: z.literal("errand"), errand: z.string(), told: nudgeKindSchema.nullish() }),
  /** Somebody asked to move it; the user decides. */
  z.object({ type: z.literal("move"), errand: z.string(), fromMs: z.number(), atMs: z.number(), allDay: z.boolean() }),
]);
export type StoryBlock = z.infer<typeof storyBlockSchema>;
export type StoryBlockType = StoryBlock["type"];
export type BlockOf<T extends StoryBlockType> = Extract<StoryBlock, { type: T }>;
export type StoryEmoji = z.infer<typeof emojiSchema>;
export type ReplyChoice = z.infer<typeof choiceSchema>;

const knownBlocks = z.array(z.unknown()).transform((blocks) =>
  blocks.flatMap((block) => {
    const parsed = storyBlockSchema.safeParse(block);
    return parsed.success ? [parsed.data] : [];
  }),
);

const signalSchema = z.object({
  key: z.string(),
  source: z.string(),
  person: z.string(),
  place: z.string(),
  quote: z.string(),
  link: z.string(),
  atMs: z.number(),
});
export type StorySignal = z.infer<typeof signalSchema>;

const partSchema = z.object({ signal: z.string().nullable(), text: z.string(), blocks: knownBlocks });
export type StoryPart = z.infer<typeof partSchema>;

export const storySchema = z.object({
  version: z.literal(1),
  at: z.number(),
  lang: z.enum(["en", "id"]).catch("en"),
  lead: z.string(),
  needsYou: z.number(),
  more: z.number().default(0),
  /** It tells again what the user asked to be reminded of. */
  reminder: z.boolean().default(false),
  signals: z.array(signalSchema),
  parts: z.array(partSchema),
});
export type Story = z.infer<typeof storySchema>;

/** What the user can do about one message. It names the message; Rust knows where it goes. */
export type StoryAct =
  /** `remindAt`: the later time this answer promises; LotusBot reminds the user then. */
  /** `declines`: the answer says no, so what the message asked for is not kept. */
  | { type: "reply"; text: string; remindAt?: number; declines?: true }
  | { type: "react"; emoji: StoryEmoji }
  | { type: "task"; title: string; workspaceId: string }
  | { type: "skip" }
  | { type: "remind"; atMs: number }
  | { type: "forget" };

/** What was done already, by message key. Each deed happens once, except a reminder, which can move. */
export const storyOutcomesSchema = z.record(
  z.string(),
  z.object({
    reply: z.object({ text: z.string() }).optional(),
    react: z.object({ emoji: emojiSchema }).optional(),
    task: z.object({ taskId: z.string(), workspaceId: z.string(), number: z.number().nullish(), title: z.string() }).optional(),
    skip: z.object({}).optional(),
    remind: z
      .object({ atMs: z.number(), state: z.enum(["waiting", "told", "answered", "cancelled"]), wroteMs: z.number().nullish() })
      .optional(),
  }),
);
export type StoryOutcomes = z.infer<typeof storyOutcomesSchema>;
export type SignalOutcome = StoryOutcomes[string];
export type SetReminder = NonNullable<SignalOutcome["remind"]>;
