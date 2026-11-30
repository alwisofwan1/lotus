import { describe, expect, it, vi } from "vitest";

import { listWholeFleet } from "../fleet-pages.js";
import type { FleetMember } from "../../../types/fleet.js";

const member = (n: number): FleetMember => ({ paneId: `p-${n}` }) as FleetMember;

/** Serves [total] members the way the desktop does: a page at a time, capped per page. */
function pagedApi(total: number, cap = 100) {
  const all = Array.from({ length: total }, (_, i) => member(i));
  return {
    listFleet: vi.fn(async (q: { page?: number; pageSize?: number; workspaceId?: string }) => {
      const size = Math.min(q.pageSize ?? 10, cap);
      const page = q.page ?? 1;
      return { items: all.slice((page - 1) * size, page * size), total, page, pageSize: size };
    }),
  };
}

describe("listWholeFleet", () => {
  // Found live 2026-11-30: `/m/bootstrap` asked with no page size, got the desktop's default 10
  // of 17, and the phone drew a project with no agents until the next socket snapshot.
  it("returns every member, not the desktop's default first page", async () => {
    const api = pagedApi(17);

    const items = await listWholeFleet(api, {});

    expect(items).toHaveLength(17);
  });

  it("walks the pages when the fleet is larger than the desktop's page cap", async () => {
    const api = pagedApi(250);

    const items = await listWholeFleet(api, {});

    expect(items.map((m) => m.paneId)).toEqual(Array.from({ length: 250 }, (_, i) => `p-${i}`));
    expect(api.listFleet).toHaveBeenCalledTimes(3);
  });

  it("passes the workspace filter through on every page", async () => {
    const api = pagedApi(5);

    await listWholeFleet(api, { workspaceId: "ws-1" });

    expect(api.listFleet).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: "ws-1", page: 1 }));
  });

  it("stops on a short page even if the total claimed more", async () => {
    const api = {
      listFleet: vi.fn(async (q: { page?: number }) =>
        ({ items: q.page === 1 ? [member(0)] : [], total: 9, page: q.page ?? 1, pageSize: 100 })),
    };

    const items = await listWholeFleet(api, {});

    expect(items).toHaveLength(1);
    expect(api.listFleet).toHaveBeenCalledTimes(1);
  });
});
