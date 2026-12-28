import { VIEWPORT_PRESETS, type DeviceMode } from "@/lib/browser-viewport";
import { SIZES, type SizedPage } from "@/modules/browser/domain/page-sizes";
import { sayDifference, type Box, type Difference, type SeenPage } from "./board-compare";
import type { HoverSeen } from "./board-compare-hover";
import { partLabel } from "./board-page";

// The page an agent built, at the sizes its design does not show. There is nothing to compare with there, so this
// says only what does not fit, or looks stretched. Pure. The page part is scripts/browser/page-fits.js.

export const SIZE_NAMES: Record<DeviceMode, string> = { mobile: "Phone", tablet: "Tablet", desktop: "Desktop" };

/** The size a design stands for. */
export const sizeOfDesign = (width: number): DeviceMode => (width < 600 ? "mobile" : width < 1100 ? "tablet" : "desktop");
export const sizesToCheck = (designWidth: number): DeviceMode[] => SIZES.filter((mode) => mode !== sizeOfDesign(designWidth));

/** One more size. `page` is null when it could not be read. */
export interface SizeLook {
  mode: DeviceMode;
  page: SizedPage | null;
  /** Object URLs, from the top down. */
  pictures: string[];
  problems: Difference[];
  /** Its own design, when it has one: then `problems` is what differs from it. */
  design?: { page: SeenPage; pictures: string[] };
}

/** What does not fit, in the words of a difference: the same list, marks and note show both. */
export function sizeProblems(page: SizedPage): Difference[] {
  const onPage = (boxes: SizedPage["misfits"][number]["boxes"]) => boxes.flatMap(({ x, y, width, height }): Box[] => {
    const left = Math.max(0, x);
    const right = Math.min(page.width, x + width);
    return right > left ? [[left, y, right - left, height]] : [];
  });
  const of = (tag: string, says: string, why: string, where: string, places: Box[]): Difference[] => (places.length === 0 ? [] : [{ what: partLabel(tag), says, why, where: where.replace(/[\s`]+/g, " ").trim(), at: places[0], places, times: places.length }]);
  return [
    ...page.misfits.flatMap((it) => (it.kind === "wide"
      ? of(it.tag, `is ${it.over} px too wide`, "It runs past the right edge of the screen.", (it.boxes.length === 1 && it.selector) || it.name, onPage(it.boxes))
      : of(it.tag, "text is cut off", "Its words do not fit in it.", (it.boxes.length === 1 && it.selector) || it.name, onPage(it.boxes)))),
    ...(page.stretched ?? []).flatMap((it) => of(it.tag, `is ${it.width} px wide`, "This is a guess: add it only if you did not want it this wide.", it.selector, onPage(it.boxes)).map((problem) => ({ ...problem, guess: true }))),
  ];
}

/** How the page stands there: nobody touches it, or the mouse is on every part. */
export type PageState = "rest" | "hover";
export interface SizeRow {
  mode: DeviceMode;
  state: PageState;
  name: string;
  w: number;
  h: number;
  /** The size the job started with. */
  own: boolean;
  /** There is a design to compare with. */
  design: boolean;
  /** False when Lotus could not look at this size. */
  read: boolean;
  problems: readonly Difference[];
  /** The number of its first problem: they count on over all sizes. */
  from: number;
}

/** Every size, from small to large; then the one that was also read with the mouse on it. */
export function sizeRows(done: { differences: readonly Difference[]; sizes: readonly SizeLook[]; hover?: (HoverSeen & { mode: DeviceMode }) | null }, design: { w: number; h: number }): SizeRow[] {
  const own = sizeOfDesign(design.w);
  const rows = SIZES.flatMap((mode): Omit<SizeRow, "from">[] => {
    const name = SIZE_NAMES[mode];
    if (mode === own) return [{ mode, state: "rest", name, w: design.w, h: design.h, own: true, design: true, read: true, problems: done.differences }];
    const look = done.sizes.find((it) => it.mode === mode);
    const { width: w, height } = VIEWPORT_PRESETS[mode];
    return look ? [{ mode, state: "rest", name, w, h: look.design?.page.view ?? height, own: false, design: look.design !== undefined, read: look.page !== null, problems: look.problems }] : [];
  });
  const over = done.hover;
  const under = over && rows.find((row) => row.mode === over.mode);
  if (over && under) rows.push({ ...under, state: "hover", name: "Hover", design: over.designed, read: over.read, problems: over.problems });
  let next = 1;
  return rows.map((row) => {
    const from = next;
    next += row.problems.length;
    return { ...row, from };
  });
}
/** What was measured to be wrong; the rest of the list is a guess. */
export const sureOf = (row: SizeRow): number => row.problems.filter((it) => !it.guess).length;
const many = (count: number, one: string) => (count === 0 ? [] : [count === 1 ? `1 ${one}` : `${count} ${one}${one === "guess" ? "es" : "s"}`]);
/** How a size is doing, in a few words. */
export function saysOf(row: SizeRow): string {
  if (!row.read) return "Could not be checked";
  if (row.state === "hover" && !row.design) return "No hover in the design";
  if (row.problems.length === 0) return row.design ? "Same as the design" : "Everything fits";
  return (row.design ? many(row.problems.length, "difference") : [...many(sureOf(row), "problem"), ...many(row.problems.length - sureOf(row), "guess")]).join(", ");
}
/** What "Fix all" sends. */
export const toFix = (row: SizeRow): Difference[] => row.problems.filter((it) => !it.guess || it.asked);
export const fixCount = (rows: readonly SizeRow[]): number => rows.reduce((sum, row) => sum + toFix(row).length, 0);
/** Where to look first: the design's own size, when something is wrong there. */
export const worstRow = (rows: readonly SizeRow[]): SizeRow | null => (rows.find((row) => row.own && row.state === "rest" && sureOf(row) > 0) ?? rows.find((row) => sureOf(row) > 0) ?? rows.find((row) => row.problems.length > 0)) ?? null;

/** For the agent that fixes them: one line each. */
export const sizeLines = (rows: readonly SizeRow[]): string[] => rows.filter((row) => !row.own && row.state === "rest").flatMap((row) => toFix(row).map((it) => (row.design ? `- at ${row.w} x ${row.h} px: ${sayDifference(it)}` : `- at ${row.w} x ${row.h} px: ${it.what}${it.times > 1 ? ` (${it.times} places)` : ""} ${it.says}${it.guess ? ", too wide for what it is" : ""} (\`${it.where ?? ""}\`)`)));
export const hoverLines = (rows: readonly SizeRow[]): string[] => rows.filter((row) => row.state === "hover").flatMap((row) => toFix(row).map((it) => `- ${sayDifference(it)}`));
