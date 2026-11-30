import { describe, expect, it } from "vitest";
import { LEASE_TTL_MS, SizeLease } from "../size-lease.js";

const DESK = { cols: 160, rows: 40 };
const PHONE = { cols: 54, rows: 30 };
const T0 = 1_000_000;

describe("SizeLease", () => {
  it("a phone takes the size and gives back the one the pane had", () => {
    const s = new SizeLease();
    expect(s.hold(undefined, PHONE, DESK, T0, 7)).toEqual({ held: true, token: 7, apply: PHONE });
    expect(s.holding).toBe(true);
    expect(s.release(7)).toEqual(DESK);
    expect(s.release(7)).toBeUndefined();
    expect(s.holding).toBe(false);
  });

  it("a release with the wrong token keeps the lease", () => {
    const s = new SizeLease();
    s.hold(undefined, PHONE, DESK, T0, 1);
    expect(s.release(2)).toBeUndefined();
    expect(s.holding).toBe(true);
  });

  it("renewing the same size applies nothing, a new size applies it", () => {
    const s = new SizeLease();
    s.hold(undefined, PHONE, DESK, T0, 1);
    expect(s.hold(1, PHONE, DESK, T0 + 10_000, 9)).toEqual({ held: true, token: 1 });
    expect(s.hold(1, { cols: 44, rows: 30 }, DESK, T0 + 10_000, 9)).toEqual({
      held: true, token: 1, apply: { cols: 44, rows: 30 },
    });
    expect(s.expiresAt).toBe(T0 + 10_000 + LEASE_TTL_MS);
  });

  it("a silent phone loses the pane after the lease and its renewal answers held:false", () => {
    const s = new SizeLease();
    s.hold(undefined, PHONE, DESK, T0, 1);
    expect(s.expire(T0 + LEASE_TTL_MS - 1)).toBeUndefined();
    expect(s.expire(T0 + LEASE_TTL_MS)).toEqual(DESK);
    expect(s.hold(1, PHONE, DESK, T0 + LEASE_TTL_MS, 9)).toEqual({ held: false });
  });

  it("a renewal after expiry but before the sweep is still lost", () => {
    const s = new SizeLease();
    s.hold(undefined, PHONE, DESK, T0, 1);
    expect(s.hold(1, PHONE, DESK, T0 + LEASE_TTL_MS, 9)).toEqual({ held: false });
  });

  it("another client's resize takes the pane back; opening Terminal again wins again", () => {
    const s = new SizeLease();
    s.hold(undefined, PHONE, DESK, T0, 1);
    expect(s.resized({ cols: 140, rows: 38 })).toEqual({ cols: 140, rows: 38 });
    expect(s.holding).toBe(false);
    expect(s.hold(1, PHONE, DESK, T0, 9)).toEqual({ held: false });
    expect(s.hold(undefined, PHONE, { cols: 140, rows: 38 }, T0, 2)).toEqual({ held: true, token: 2, apply: PHONE });
    expect(s.release(2)).toEqual({ cols: 140, rows: 38 });
  });

  it("restores nothing when the pane already had the phone's size", () => {
    const s = new SizeLease();
    expect(s.hold(undefined, PHONE, PHONE, T0, 1)).toEqual({ held: true, token: 1 });
    expect(s.release(1)).toBeUndefined();
  });
});
