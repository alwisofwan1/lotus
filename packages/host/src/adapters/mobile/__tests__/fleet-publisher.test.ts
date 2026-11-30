import { describe, expect, it, vi } from "vitest";

import { FleetPublisher, type FleetStamp } from "../fleet-publisher.js";
import type { FleetMember } from "../../../types/fleet.js";

const member = (paneId: string): FleetMember => ({
  paneId,
  workspaceId: "ws",
  agentType: "claude",
  title: paneId,
  status: "live",
  isAlive: true,
}) as FleetMember;

/** A read that resolves only when the test says so, so two reads can be made to overlap. */
function gatedReads() {
  const pending: Array<(cells: FleetMember[]) => void> = [];
  const read = vi.fn(() => new Promise<FleetMember[]>((resolve) => pending.push(resolve)));
  return { read, answer: (i: number, cells: FleetMember[]) => pending[i]!(cells), started: () => pending.length };
}

function publisher(read: () => Promise<FleetMember[]>, connected = true) {
  const published: Array<{ cells: string[]; stamp: FleetStamp }> = [];
  const pub = new FleetPublisher({
    read,
    publish: (cells, stamp) => published.push({ cells: cells.map((c) => c.paneId), stamp }),
    shouldRead: () => connected,
    warn: () => undefined,
    epoch: "boot-1",
  });
  return { pub, published };
}

describe("FleetPublisher", () => {
  it("never runs two reads at once, so an older answer cannot be published after a newer one", async () => {
    const reads = gatedReads();
    const { pub, published } = publisher(reads.read);

    const first = pub.push();
    const second = pub.push();
    expect(reads.started()).toBe(1);

    reads.answer(0, [member("a"), member("b"), member("c")]);
    await vi.waitFor(() => expect(reads.started()).toBe(2));
    reads.answer(1, [member("a"), member("c")]);
    await Promise.all([first, second]);

    expect(published.map((p) => p.cells)).toEqual([["a", "b", "c"], ["a", "c"]]);
  });

  it("folds many requests made during one read into a single follow-up read", async () => {
    const reads = gatedReads();
    const { pub } = publisher(reads.read);

    const all = [pub.push(), pub.push(), pub.push(), pub.push()];
    reads.answer(0, []);
    await vi.waitFor(() => expect(reads.started()).toBe(2));
    reads.answer(1, []);
    await Promise.all(all);

    expect(reads.read).toHaveBeenCalledTimes(2);
  });

  it("stamps each snapshot with its boot epoch and a sequence that only grows", async () => {
    const { pub, published } = publisher(async () => [member(`p-${Math.random()}`)]);

    await pub.push();
    await pub.push();

    expect(published.map((p) => p.stamp.fleetEpoch)).toEqual(["boot-1", "boot-1"]);
    expect(published[1]!.stamp.fleetSeq).toBeGreaterThan(published[0]!.stamp.fleetSeq);
  });

  it("takes a bootstrap's stamp from the same counter, so the phone can order both lanes", async () => {
    const { pub, published } = publisher(async () => [member("a")]);

    const boot = pub.stamp();
    await pub.push();

    expect(published[0]!.stamp.fleetSeq).toBeGreaterThan(boot.fleetSeq);
  });

  it("publishes an unchanged fleet once, but keeps the latest stamp for a socket that attaches", async () => {
    const { pub, published } = publisher(async () => [member("a")]);

    await pub.push();
    await pub.push();

    expect(published).toHaveLength(1);
    expect(pub.latest()?.stamp.fleetSeq).toBeGreaterThan(published[0]!.stamp.fleetSeq);
    expect(pub.latest()?.cells.map((c) => c.paneId)).toEqual(["a"]);
  });

  it("does not read while no phone is connected", async () => {
    const read = vi.fn(async () => []);
    const { pub } = publisher(read, false);

    await pub.push();

    expect(read).not.toHaveBeenCalled();
    expect(pub.latest()).toBeNull();
  });

  it("reports a failed read and stays usable", async () => {
    const warn = vi.fn();
    let fail = true;
    const published: string[][] = [];
    const pub = new FleetPublisher({
      read: async () => {
        if (fail) throw new Error("desktop away");
        return [member("a")];
      },
      publish: (cells) => published.push(cells.map((c) => c.paneId)),
      shouldRead: () => true,
      warn,
    });

    await pub.push();
    fail = false;
    await pub.push();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(published).toEqual([["a"]]);
  });
});
