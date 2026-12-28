"use client";
import type { CSSProperties } from "react";
import type { Box } from "../../services/board-agent/board-compare";
import { saysOf, type PageState, type SizeRow } from "../../services/board-agent/board-compare-sizes";

const NAMES: Record<PageState, string> = { rest: "Normal", hover: "Hover" };

/** The same page when nobody touches it, and with the mouse on it: words on the page's own line. */
export function BoardCompareStates({ rows, now, busy, onState }: { rows: readonly SizeRow[]; now: SizeRow; busy: boolean; onState: (state: PageState) => void }) {
  return (
    <div className="board-compare-states" role="group" aria-label="State of the page">
      {rows.map((row) => (
        <button key={row.state} type="button" disabled={!row.read} aria-pressed={row === now} aria-label={busy ? undefined : `${NAMES[row.state]}, ${saysOf(row)}`} title={row.read ? undefined : "Lotus could not check this"} onClick={() => onState(row.state)}>
          {!busy && row.problems.length > 0 ? <i aria-hidden="true" /> : null}{NAMES[row.state]}
        </button>
      ))}
    </div>
  );
}

const meets = (a: Box, b: Box) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/** A small mouse on each part that answers to one. `lit`: only on these, while the user looks at one difference. */
export function BoardComparePointers({ spots, lit, top, h, zoom }: { spots: readonly Box[]; lit: readonly Box[] | null; top: number; h: number; zoom: number }) {
  // On a small page a full-size mouse would lie over the next part and its number.
  const size = Math.max(0.6, Math.min(1, zoom));
  return spots.map((spot, i) => {
    const [x, y, w, height] = spot;
    const at = y + height * 0.4 - top;
    if (at < 0 || at > h || (lit && !lit.some((it) => meets(it, spot)))) return null;
    // On the words of a link it stands at their start: the number is at their end.
    return (
      <svg key={spot.join()} className="board-compare-pointer" viewBox="0 0 24 24" width={22} height={22} aria-hidden="true" style={{ left: x + w * (w > 180 ? 0.72 : 0.2), top: at, "--p": size / zoom, animationDelay: `${120 + i * 60}ms` } as CSSProperties}>
        <path d="M5 3l14 8-6.2 1.6L9.6 18.5z" />
      </svg>
    );
  });
}
