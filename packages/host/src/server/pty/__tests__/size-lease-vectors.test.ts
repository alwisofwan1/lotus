/** Replays `contract/size-lease-vectors.json`; the desktop's `lotus-pty` replays the same file. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LEASE_TTL_MS, SizeLease, type Size } from "../size-lease.js";

type Pair = [number, number] | null;
interface Step {
  at: number;
  do: "hold" | "release" | "expire" | "resize";
  token?: number | null;
  size?: Pair;
  current?: Pair;
  fresh?: number;
  expect: { held?: boolean; token?: number; apply?: Pair };
}

const here = dirname(fileURLToPath(import.meta.url));
const vectors = JSON.parse(readFileSync(join(here, "../../../../../../contract/size-lease-vectors.json"), "utf8")) as {
  leaseTtlMs: number;
  cases: { name: string; steps: Step[] }[];
};

const size = (pair: Pair | undefined): Size | undefined => (pair ? { cols: pair[0], rows: pair[1] } : undefined);

describe("size lease vectors", () => {
  it("lasts as long as the contract says", () => {
    expect(LEASE_TTL_MS).toBe(vectors.leaseTtlMs);
  });

  it.each(vectors.cases)("$name", ({ steps }) => {
    const lease = new SizeLease();
    for (const step of steps) {
      const want = size(step.expect.apply);
      if (step.do === "hold") {
        const got = lease.hold(step.token ?? undefined, size(step.size)!, size(step.current)!, step.at, step.fresh!);
        const expected = step.expect.held
          ? want === undefined
            ? { held: true, token: step.expect.token }
            : { held: true, token: step.expect.token, apply: want }
          : { held: false };
        expect(got).toEqual(expected);
      } else if (step.do === "release") {
        expect(lease.release(step.token!)).toEqual(want);
      } else if (step.do === "expire") {
        expect(lease.expire(step.at)).toEqual(want);
      } else {
        expect(lease.resized(size(step.size)!)).toEqual(want);
      }
    }
  });
});
