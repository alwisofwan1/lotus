import type { ComponentType } from "react";
import type { BlockOf, StoryBlock, StoryBlockType } from "../../../domain/story/story";
import { CheerBlock } from "./CheerBlock";
import { DeadlineBlock } from "./DeadlineBlock";
import { ErrandBlock } from "./ErrandBlock";
import { MoveBlock } from "./MoveBlock";
import { ReplyBlock } from "./ReplyBlock";
import { SlotsBlock } from "./SlotsBlock";
import { TaskBlock } from "./TaskBlock";

/**
 * Every tool a story can hold. A new one is: a variant in `watch/story.rs`, its schema in
 * `domain/story/story.ts`, and a component here; the compiler asks for the last one.
 */
const BLOCKS: { [T in StoryBlockType]: ComponentType<{ block: BlockOf<T> }> } = {
  deadline: DeadlineBlock,
  reply: ReplyBlock,
  slots: SlotsBlock,
  task: TaskBlock,
  cheer: CheerBlock,
  errand: ErrandBlock,
  move: MoveBlock,
};

export function StoryBlockView({ block }: { block: StoryBlock }) {
  // The registry pairs each type with its own component, which a lookup by union cannot express.
  const Block = BLOCKS[block.type] as ComponentType<{ block: StoryBlock }>;
  return <Block block={block} />;
}
