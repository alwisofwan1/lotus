import { createContext, useContext, type MouseEvent } from "react";
import type { ReplyChoice, SignalOutcome, StoryAct, StorySignal } from "../../domain/story/story";
import type { StoryWords } from "../../domain/story/words";

/** What every block can use, whatever it draws. */
export interface StoryDesk {
  words: StoryWords;
  /** When the story was told. */
  at: number;
  /** The story reminds the user of an earlier one. */
  reminder: boolean;
  signal: (key: string) => StorySignal | null;
  outcome: (key: string) => SignalOutcome;
  /** Rejects with the reason when it did not work; the block shows it and keeps the user's words. */
  act: (signal: string, act: StoryAct) => Promise<void>;
  open: (link: string, event?: MouseEvent) => void;
}

/** One part of the story: the message its blocks are about, and the answer picked so far. */
export interface StoryPartState {
  signal: StorySignal | null;
  /** Shared, so the time rail moves with the answer picked below it. */
  choice: ReplyChoice | null;
  pick: (choice: ReplyChoice) => void;
}

export const StoryDeskContext = createContext<StoryDesk | null>(null);
export const StoryPartContext = createContext<StoryPartState | null>(null);

export function useStoryDesk(): StoryDesk {
  const desk = useContext(StoryDeskContext);
  if (!desk) throw new Error("A story block needs a StoryCard around it");
  return desk;
}

export function useStoryPart(): StoryPartState {
  const part = useContext(StoryPartContext);
  if (!part) throw new Error("A story block needs a story part around it");
  return part;
}
