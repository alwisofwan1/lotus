import { readFileSync } from "node:fs";

import { atomicWriteSync } from "./atomic-write.js";

/** A value kept across host restarts. `load` is undefined when there is nothing readable. */
export interface Snapshot {
  load(): unknown;
  save(value: unknown): void;
}

export function jsonFileSnapshot(path: string): Snapshot {
  return {
    load: () => {
      try {
        return JSON.parse(readFileSync(path, "utf8")) as unknown;
      } catch {
        return undefined;
      }
    },
    save: (value) => atomicWriteSync(path, value),
  };
}
