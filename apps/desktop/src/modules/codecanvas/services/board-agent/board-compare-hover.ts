import type { DeviceMode } from "@/lib/browser-viewport";
import { comparePages, type Box, type Difference, type SeenPage, type SeenPart } from "./board-compare";

// The page with the mouse on every part, beside its design the same way (scripts/browser/page-hover.js). Pure.
// One size is enough: what a mouse changes does not depend on the width.

export interface HoverSeen {
  /** What changes in the design with the mouse on it, and is not the same on the page. */
  problems: Difference[];
  /** False when nothing changes in the design: there is nothing to compare with. */
  designed: boolean;
  /** False when Lotus could not see what the page does. */
  read: boolean;
  /** Menus and tips open on a mouse. They stay shut, and are not compared. */
  opens: boolean;
  /** Where a mouse changes something on the page, or should. */
  spots: Box[];
}
export interface HoverLook extends HoverSeen {
  mode: DeviceMode;
  design: { page: SeenPage; pictures: string[] };
  code: { page: SeenPage; pictures: string[] };
}

const keyOf = (part: SeenPart) => JSON.stringify(part);
/** The parts that look or stand differently with the mouse on them. */
function changed(rest: SeenPage, hover: SeenPage): Set<SeenPart> {
  const before = new Set(rest.parts.map(keyOf));
  return new Set(hover.parts.filter((part) => !before.has(keyOf(part))));
}

const within = ([x, y, w, h]: Box, [X, Y, W, H]: Box) => x >= X - 1 && y >= Y - 1 && x + w <= X + W + 1 && y + h <= Y + H + 1;
const MAX_SPOTS = 12;
/** One for a button and the words in it. */
function outer(boxes: readonly Box[]): Box[] {
  const large = [...boxes].sort((a, b) => b[2] * b[3] - a[2] * a[3]);
  return large.filter((box, i) => !large.slice(0, i).some((other) => within(box, other))).slice(0, MAX_SPOTS);
}

export function compareHover(design: { rest: SeenPage; hover: SeenPage }, code: { rest: SeenPage; hover: SeenPage }, missing: readonly string[] = []): HoverSeen {
  const [wanted, real] = [changed(design.rest, design.hover), changed(code.rest, code.hover)];
  const read = !(code.hover.blind && real.size === 0);
  // What is wrong without a mouse is in that list already.
  const known = new Set(comparePages(design.rest, code.rest, missing).map((it) => `${it.what} ${it.says}`));
  const problems = read && wanted.size > 0 ? comparePages(design.hover, code.hover, missing, (part) => wanted.has(part)).filter((it) => !known.has(`${it.what} ${it.says}`)) : [];
  return { problems, designed: wanted.size > 0, read, opens: Boolean(design.hover.opens || code.hover.opens), spots: outer([...[...real].map((part) => part.b), ...problems.flatMap((it) => it.places)]) };
}
