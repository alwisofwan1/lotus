import type { Node, NodeChange } from "@xyflow/react";
import { nodeRect, boundsOf, type Rect } from "./board-agent/board-shapes";

/**
 * Groups of drawn shapes: one click takes all of a group, and it moves as one. A shape carries the ids of the
 * groups it is in, outermost first (`data.shapeGroups`), so a group can hold a group. A double-click goes one
 * group in (`entered`), where its parts can be picked by themselves. Nothing to do with a Frame, which is a place.
 */
export const groupsOf = (node: Node): readonly string[] => {
  const ids = node.type === "shape" ? (node.data as { shapeGroups?: unknown }).shapeGroups : undefined;
  return Array.isArray(ids) ? (ids as string[]) : [];
};

/** The group a click on this shape takes: the outermost, or the next one in when its parent is entered. */
export function unitOf(node: Node, entered: string | null): string | null {
  const ids = groupsOf(node);
  return ids[entered ? ids.indexOf(entered) + 1 : 0] ?? null;
}

/** Every group with two or more shapes. One left alone after its mates were deleted is no group any more. */
function membersByUnit(nodes: readonly Node[], entered: string | null): Map<string, Node[]> {
  const out = new Map<string, Node[]>();
  for (const n of nodes) {
    const unit = unitOf(n, entered);
    if (unit) out.set(unit, [...(out.get(unit) ?? []), n]);
  }
  for (const [unit, members] of out) if (members.length < 2) out.delete(unit);
  return out;
}

/** These nodes with the rest of the groups they are in. */
export function withMates(nodes: readonly Node[], picked: readonly Node[], entered: string | null): Node[] {
  const units = membersByUnit(nodes, entered);
  const have = new Set(picked.map((n) => n.id));
  const extra = picked.flatMap((n) => units.get(unitOf(n, entered) ?? "") ?? []).filter((n) => !have.has(n.id) && have.add(n.id));
  return [...picked, ...extra];
}

/** The groups that are selected as a whole, each with the box around it. */
export function selectedGroups(nodes: readonly Node[], entered: string | null): Array<{ id: string; box: Rect; members: string[] }> {
  if (!nodes.some((n) => n.selected && groupsOf(n).length > 0)) return [];
  return [...membersByUnit(nodes, entered)]
    .filter(([, members]) => members.every((n) => n.selected))
    .map(([id, members]) => ({ id, box: boundsOf(members.map(nodeRect))!, members: members.map((n) => n.id) }));
}

/** Two or more shapes that are not already just one group. */
export function canGroupShapes(nodes: readonly Node[], entered: string | null): boolean {
  const picked = nodes.filter((n) => n.type === "shape" && n.selected);
  if (picked.length < 2) return false;
  const groups = selectedGroups(nodes, entered);
  return !(groups.length === 1 && groups[0].members.length === picked.length);
}

/** New `shapeGroups` per shape: the selection becomes one group, inside the group that is entered. */
export function groupShapes(nodes: readonly Node[], entered: string | null, id: string): Map<string, string[]> {
  return new Map(nodes.filter((n) => n.type === "shape" && n.selected).map((n) => {
    const ids = groupsOf(n);
    const at = entered ? ids.indexOf(entered) + 1 : 0;
    return [n.id, [...ids.slice(0, at), id, ...ids.slice(at)]];
  }));
}

/** New `shapeGroups` per shape: each selected group comes apart by one level; groups inside it stay. */
export function ungroupShapes(nodes: readonly Node[], entered: string | null): Map<string, string[]> {
  const gone = new Set(selectedGroups(nodes, entered).map((g) => g.id));
  return new Map(nodes.filter((n) => groupsOf(n).some((id) => gone.has(id))).map((n) => [n.id, groupsOf(n).filter((id) => !gone.has(id))]));
}

/**
 * React Flow's changes, widened to whole groups: a mate is selected and dragged along. During a marquee React Flow
 * lets go of every node outside it on each move, so there a mate stays as long as one of its group is inside.
 */
export function widenToGroups(nodes: readonly Node[], changes: NodeChange<Node>[], entered: string | null, marquee: boolean): NodeChange<Node>[] {
  const relevant = changes.some((c) => c.type === "select" || (c.type === "position" && c.dragging !== undefined));
  if (!relevant) return changes;
  const units = membersByUnit(nodes, entered);
  if (units.size === 0) return changes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const matesOf = (id: string): Node[] => {
    const node = byId.get(id);
    return (node && units.get(unitOf(node, entered) ?? "")) ?? [];
  };

  const select = new Map<string, boolean>();
  for (const c of changes) if (c.type === "select") select.set(c.id, c.selected);
  const asked = new Map(select);
  for (const [id, on] of asked) if (!on && !marquee) for (const m of matesOf(id)) select.set(m.id, false);
  for (const [id, on] of asked) {
    const mates = matesOf(id);
    if (on || (marquee && mates.some((m) => asked.get(m.id) ?? m.selected))) for (const m of mates) select.set(m.id, true);
  }

  const moved = new Set(changes.flatMap((c) => (c.type === "position" ? [c.id] : [])));
  const carried: NodeChange<Node>[] = [];
  for (const c of changes) {
    if (c.type !== "position" || c.dragging === undefined || !c.position) continue;
    const from = byId.get(c.id)!.position;
    for (const m of matesOf(c.id)) {
      if (moved.has(m.id)) continue;
      moved.add(m.id);
      carried.push({ id: m.id, type: "position", dragging: c.dragging, position: { x: m.position.x + c.position.x - from.x, y: m.position.y + c.position.y - from.y } });
    }
  }
  return [
    ...changes.filter((c) => c.type !== "select"),
    ...carried,
    ...[...select].map(([id, selected]) => ({ id, type: "select" as const, selected })),
  ];
}
