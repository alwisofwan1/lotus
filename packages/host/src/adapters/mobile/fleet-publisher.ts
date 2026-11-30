import { randomUUID } from "node:crypto";

import type { FleetMember } from "../../types/fleet.js";

/**
 * Orders fleet snapshots for a phone that gets them from two lanes (`/m/bootstrap` and the
 * socket). The epoch changes on every host start, so a restarted host's low numbers are not
 * mistaken for old ones.
 */
export interface FleetStamp {
  fleetEpoch: string;
  fleetSeq: number;
}

export interface FleetPublisherDeps {
  read: () => Promise<FleetMember[]>;
  publish: (cells: FleetMember[], stamp: FleetStamp) => void;
  /** False while no phone is connected: idle devices stay idle. */
  shouldRead: () => boolean;
  warn: (error: unknown) => void;
  onSnapshot?: (cells: FleetMember[]) => void;
  epoch?: string;
}

/** Reads and publishes the fleet one read at a time; requests made during a read fold into one more. */
export class FleetPublisher {
  private readonly epoch: string;
  private seq = 0;
  private running: Promise<void> | null = null;
  private again = false;
  private lastJson = "";
  private last: { cells: FleetMember[]; stamp: FleetStamp } | null = null;

  constructor(private readonly deps: FleetPublisherDeps) {
    this.epoch = deps.epoch ?? randomUUID();
  }

  /** Taken when a read starts: the snapshot is at least as new as the moment it was asked for. */
  stamp(): FleetStamp {
    this.seq += 1;
    return { fleetEpoch: this.epoch, fleetSeq: this.seq };
  }

  latest(): { cells: FleetMember[]; stamp: FleetStamp } | null {
    return this.last;
  }

  push(): Promise<void> {
    if (this.running !== null) {
      this.again = true;
      return this.running;
    }
    this.running = this.drain().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async drain(): Promise<void> {
    do {
      this.again = false;
      await this.once();
    } while (this.again);
  }

  private async once(): Promise<void> {
    if (!this.deps.shouldRead()) return;
    const stamp = this.stamp();
    try {
      const cells = await this.deps.read();
      this.last = { cells, stamp };
      this.deps.onSnapshot?.(cells);
      const json = JSON.stringify(cells);
      if (json === this.lastJson) return;
      this.lastJson = json;
      this.deps.publish(cells, stamp);
    } catch (err) {
      this.deps.warn(err);
    }
  }
}
