import { describe, expect, it } from "vitest";
import type { Node, NodeChange } from "@xyflow/react";
import { shapeNode } from "../canvas-node-factory";
import { placeShapes, takeShapes } from "../canvas-shape-copy";
import { canGroupShapes, groupShapes, groupsOf, selectedGroups, ungroupShapes, widenToGroups } from "../canvas-shape-groups";

const shape = (id: string, x: number, groups: string[] = [], selected = false): Node => ({
  ...shapeNode({ id, shape: "rectangle", position: { x, y: 0 }, size: { w: 100, h: 50 }, shapeGroups: groups }), selected,
});
const pick = (id: string, selected: boolean): NodeChange<Node> => ({ id, type: "select", selected });
const picks = (changes: NodeChange<Node>[]) => Object.fromEntries(changes.flatMap((c) => (c.type === "select" ? [[c.id, c.selected]] : [])));
const save = (nodes: Node[], next: Map<string, string[]>) => nodes.map((n) => (next.has(n.id) ? { ...n, data: { ...n.data, shapeGroups: next.get(n.id) } } : n));

describe("shape groups", () => {
  it("groups, puts a group in a group, and takes one level apart at a time", () => {
    let nodes = [shape("a", 0, [], true), shape("b", 200, [], true), shape("c", 400)];
    nodes = save(nodes, groupShapes(nodes, null, "in"));
    expect(selectedGroups(nodes, null)).toEqual([{ id: "in", box: { x: 0, y: 0, w: 300, h: 50 }, members: ["a", "b"] }]);
    expect(canGroupShapes(nodes, null)).toBe(false);
    nodes = nodes.map((n) => ({ ...n, selected: true }));
    expect(canGroupShapes(nodes, null)).toBe(true);
    nodes = save(nodes, groupShapes(nodes, null, "out"));
    expect(nodes.map(groupsOf)).toEqual([["out", "in"], ["out", "in"], ["out"]]);
    nodes = save(nodes, ungroupShapes(nodes, null));
    expect(nodes.map(groupsOf)).toEqual([["in"], ["in"], []]);
  });

  it("picks and lets go of a whole group, but one part inside the entered group", () => {
    const nodes = [shape("a", 0, ["g"]), shape("b", 200, ["g"]), shape("c", 400)];
    expect(picks(widenToGroups(nodes, [pick("a", true)], null, false))).toEqual({ a: true, b: true });
    expect(picks(widenToGroups(nodes, [pick("a", false), pick("c", true)], null, false))).toEqual({ a: false, b: false, c: true });
    expect(picks(widenToGroups(nodes, [pick("a", true)], "g", false))).toEqual({ a: true });
  });

  it("keeps the group during a marquee while one part is inside, and drops it when none is", () => {
    const nodes = [shape("a", 0, ["g"], true), shape("b", 200, ["g"], true)];
    expect(picks(widenToGroups(nodes, [pick("b", false)], null, true))).toEqual({ a: true, b: true });
    expect(picks(widenToGroups(nodes, [pick("a", false), pick("b", false)], null, true))).toEqual({ a: false, b: false });
  });

  it("drags the mates along once", () => {
    const nodes = [shape("a", 0, ["g"]), shape("b", 200, ["g"]), shape("c", 400)];
    const out = widenToGroups(nodes, [{ id: "a", type: "position", dragging: true, position: { x: 10, y: 5 } }], null, false);
    expect(out.map((c) => c.type === "position" && [c.id, c.position])).toEqual([["a", { x: 10, y: 5 }], ["b", { x: 210, y: 5 }]]);
  });

  it("a copied group is a new group; one part of it is copied loose", () => {
    const nodes = [shape("a", 0, ["g"]), shape("b", 200, ["g"])];
    let n = 0;
    const copy = (ids: string[]) => placeShapes(takeShapes(nodes, [], new Set(ids)), { newId: () => `n${n++}`, offset: 24 }).nodes.map(groupsOf);
    const [first, second] = copy(["a", "b"]);
    expect(first).toEqual(second);
    expect(first).not.toEqual(["g"]);
    expect(copy(["a"])).toEqual([[]]);
  });
});
