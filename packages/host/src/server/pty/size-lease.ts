// Standalone twin of the desktop's `lotus-pty/src/size_lease.rs` (ADR-6 addendum): same 30 s lease.
// One difference: the phone types through `/api/sessions/:id/input` too, so input cannot mark a
// takeover here; `/api/sessions/:id/resize`, which the phone never calls, does.
// Pure state, no I/O and no clock: each method answers the size to apply; `manager.ts` applies it.

/** How long a phone's hold lasts without a renewal. */
export const LEASE_TTL_MS = 30_000;

export interface Size {
  cols: number;
  rows: number;
}

interface Lease {
  token: number;
  size: Size;
  expiresAt: number;
}

/** What a phone's request came to. */
export type Hold =
  /** The phone holds the size; apply `apply` if it is set. */
  | { held: true; token: number; apply?: Size }
  /** The token is not the live lease — another client took the pane back, or the lease ran out. */
  | { held: false };

export class SizeLease {
  /** The size the pane gets back when the lease ends. Undefined until a hold or a resize. */
  private own: Size | undefined;
  private lease: Lease | undefined;

  /** Whether a phone holds this pane right now (expired-but-unswept counts as held). */
  get holding(): boolean {
    return this.lease !== undefined;
  }

  /**
   * Another client resized the pane. With no lease it simply applies; under a lease it is a
   * takeover — the lease ends and this size wins. Always answers the size to apply.
   */
  resized(size: Size): Size {
    this.own = size;
    this.lease = undefined;
    return size;
  }

  /**
   * A phone asks to hold `size`. No token starts a new lease and always succeeds (the operator
   * just opened Terminal); a token renews, and fails if it is not the live, unexpired one.
   * `current` is the pane's size now: what it gets back if nobody else ever set one.
   */
  hold(token: number | undefined, size: Size, current: Size, now: number, freshToken: number): Hold {
    let kept: number;
    if (token === undefined) {
      kept = freshToken;
    } else if (this.lease !== undefined && this.lease.token === token && this.lease.expiresAt > now) {
      kept = token;
    } else {
      return { held: false };
    }
    const before = this.lease?.size ?? current;
    if (this.own === undefined) this.own = current;
    this.lease = { token: kept, size, expiresAt: now + LEASE_TTL_MS };
    return same(before, size) ? { held: true, token: kept } : { held: true, token: kept, apply: size };
  }

  /** The phone left Terminal. Answers the size to restore if this token was holding the pane. */
  release(token: number): Size | undefined {
    return this.lease?.token === token ? this.end() : undefined;
  }

  /** The phone went quiet past its lease. */
  expire(now: number): Size | undefined {
    return this.lease !== undefined && this.lease.expiresAt <= now ? this.end() : undefined;
  }

  /** When the live lease runs out, for the manager's timer. */
  get expiresAt(): number | undefined {
    return this.lease?.expiresAt;
  }

  private end(): Size | undefined {
    const held = this.lease;
    if (held === undefined) return undefined;
    this.lease = undefined;
    return this.own !== undefined && !same(this.own, held.size) ? this.own : undefined;
  }
}

function same(a: Size, b: Size): boolean {
  return a.cols === b.cols && a.rows === b.rows;
}
