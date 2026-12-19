/**
 * Placeholder node-id for a node CREATED earlier in the same batch. `resolveNlIntents` predicts each
 * spawn's auto-assigned name and grows a working node index, so a later step ("…and focus Iris") can
 * resolve against a sibling that doesn't exist on the canvas yet. The real id isn't known until the
 * create executes, so the target carries this placeholder; the executor rebinds it to the real id at
 * apply time (see `bindBatchNodeIds` in canvas-nl-runner.ts). Index = the creating resolution's index.
 */
const BATCH_NODE_PREFIX = "__nl_batch_";
export const batchNodeId = (index: number): string => `${BATCH_NODE_PREFIX}${index}`;
export const isBatchNodeId = (id: string): boolean => id.startsWith(BATCH_NODE_PREFIX);
export const batchNodeIndex = (id: string): number | null => {
  if (!isBatchNodeId(id)) return null;
  const n = Number.parseInt(id.slice(BATCH_NODE_PREFIX.length), 10);
  return Number.isInteger(n) ? n : null;
};
