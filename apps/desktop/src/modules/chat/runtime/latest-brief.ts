import { tauriInvoke } from "@/lib/tauri/runtime";
import { morningBriefSchema, type MorningBrief } from "../domain/morning-brief";

export interface LatestBrief {
  automation: string;
  brief: MorningBrief;
}

/** The last morning brief LotusBot got (#388), or null; a reply that does not parse is null. */
export async function getLatestBrief(): Promise<LatestBrief | null> {
  const raw = await tauriInvoke<{ automation: string; brief: unknown } | null>("lotusbot_latest_brief");
  if (!raw) return null;
  const parsed = morningBriefSchema.safeParse(raw.brief);
  return parsed.success ? { automation: raw.automation, brief: parsed.data } : null;
}

/** The newest brief the user opened or put away, by its time; this Mac only. */
const SEEN_KEY = "lotus.lotusbot.briefSeenAt";

export function briefSeenAt(): number {
  try {
    return Number(window.localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}

export function markBriefSeen(at: number): void {
  try {
    window.localStorage.setItem(SEEN_KEY, String(Math.max(at, briefSeenAt())));
  } catch {
    // Storage off: the card shows again next start, nothing worse.
  }
}
