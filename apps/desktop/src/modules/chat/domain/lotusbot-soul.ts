// LotusBot's Soul (#383, ADR-0070 §1–4): the name, avatar and free text the user writes for it.
// Rust keeps it in `soul.md` and sends at most SOUL_CAP bytes of the text with each message.

export interface LotusBotSoul {
  name: string;
  /** One emoji; null draws the name's initial. */
  avatar: string | null;
  body: string;
}

/** Same as `soul::CAP` in Rust. */
export const SOUL_CAP = 4096;

/** Starting points that set tone only; nothing here touches approvals (ADR-0070 §4). */
export const SOUL_PRESETS: readonly { label: string; body: string }[] = [
  {
    label: "Concise",
    body: "Tone: concise and neutral. Lead with the answer, then only the details that matter.\nReply in the language the user writes in. No small talk.",
  },
  {
    label: "Casual",
    body: "Tone: relaxed and friendly, like a colleague at the next desk. Short sentences, plain words.\nReply in the language the user writes in. A little humour is fine; padding is not.",
  },
  {
    label: "Formal",
    body: "Tone: formal and polite. Complete sentences, no slang, no emoji.\nReply in the language the user writes in. Summarise first, then give the details in order.",
  },
];

/** What the rail, header and Pocket draw for LotusBot. */
export function soulAvatar(soul: Pick<LotusBotSoul, "name" | "avatar">): string {
  if (soul.avatar) return soul.avatar;
  const first = Array.from(soul.name.trim())[0];
  return first ? first.toUpperCase() : "L";
}

export function soulBytes(text: string): number {
  return new TextEncoder().encode(text.trim()).length;
}

/** "0.6 / 4 KB", and whether LotusBot gets only the first SOUL_CAP bytes. */
export function soulMeter(bytes: number): { label: string; over: boolean } {
  return { label: `${(bytes / 1024).toFixed(1)} / ${SOUL_CAP / 1024} KB`, over: bytes > SOUL_CAP };
}

export type SoulSource = { kind: "preset" | "edited"; label: string } | { kind: "own" } | { kind: "empty" };

/** Where the editor's text came from, so Settings can say "Using Casual", "Casual, edited" or "Your own text". */
export function soulSource(body: string, startedFrom: string | null): SoulSource {
  const text = body.trim();
  if (!text) return { kind: "empty" };
  const same = SOUL_PRESETS.find((p) => p.body === text);
  if (same) return { kind: "preset", label: same.label };
  return startedFrom ? { kind: "edited", label: startedFrom } : { kind: "own" };
}
