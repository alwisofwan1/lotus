import type { FleetMember, ListFleetQuery, ListFleetResponse } from "../../types/fleet.js";

/** The desktop's own cap (`MAX_PAGE_SIZE` in `api_server/handlers/fleet.rs`). */
const PAGE_SIZE = 100;

/** Guards against a desktop whose `total` never matches what it serves. */
const MAX_PAGES = 50;

/**
 * Every fleet member, across pages. The phone replaces a host's whole list with what it gets,
 * so a partial page reads as agents that ended.
 */
export async function listWholeFleet(
  api: { listFleet: (q: ListFleetQuery) => Promise<ListFleetResponse> },
  query: Pick<ListFleetQuery, "workspaceId">,
): Promise<FleetMember[]> {
  const items: FleetMember[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await api.listFleet({ ...query, page, pageSize: PAGE_SIZE });
    items.push(...res.items);
    // A short page is the last one, whatever `total` says (or whether it says anything).
    if (res.items.length < PAGE_SIZE || items.length >= res.total) break;
  }
  return items;
}
