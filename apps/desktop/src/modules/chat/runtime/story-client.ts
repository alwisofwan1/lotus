import { tauriInvoke } from "@/lib/tauri/runtime";
import { storyOutcomesSchema, storySchema, type Story, type StoryAct, type StoryOutcomes } from "../domain/story/story";

export interface LatestStory {
  runId: string;
  story: Story;
}

/** The newest story for the corner slip (ADR-0072), or null: none, slip off, or not readable here. */
export async function getLatestStory(): Promise<LatestStory | null> {
  const raw = await tauriInvoke<{ runId: string; story: unknown } | null>("lotusbot_latest_story");
  if (!raw) return null;
  const parsed = storySchema.safeParse(raw.story);
  return parsed.success ? { runId: raw.runId, story: parsed.data } : null;
}

const outcomes = (raw: unknown): StoryOutcomes => storyOutcomesSchema.catch({}).parse(raw);

export async function getStoryOutcomes(runId: string): Promise<StoryOutcomes> {
  return outcomes(await tauriInvoke<unknown>("lotusbot_story_outcomes", { runId }));
}

/** Does one thing about one message, and returns all that was done with the story. */
export async function actOnStory(runId: string, signal: string, act: StoryAct): Promise<StoryOutcomes> {
  return outcomes(await tauriInvoke<unknown>("lotusbot_story_act", { runId, signal, act }));
}

export interface StoryProject {
  id: string;
  name: string;
}

/** The local projects a task can go to. */
export async function getStoryProjects(): Promise<StoryProject[]> {
  return (await tauriInvoke<StoryProject[] | null>("lotusbot_story_projects")) ?? [];
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage off: forgotten at the next start, nothing worse.
  }
}

/** The newest story the user saw or put away, by its time; this Mac only. */
const SEEN_KEY = "lotus.lotusbot.storySeenAt";
export const storySeenAt = (): number => Number(read(SEEN_KEY)) || 0;
export const markStorySeen = (at: number): void => write(SEEN_KEY, String(Math.max(at, storySeenAt())));

/** The project the last task went to: the next one starts there. */
const PROJECT_KEY = "lotus.lotusbot.taskProject";
export const lastTaskProject = (): string | null => read(PROJECT_KEY);
export const rememberTaskProject = (id: string): void => write(PROJECT_KEY, id);
