"use client";
import type { CSSProperties, RefObject } from "react";
import { Panel } from "@xyflow/react";
import { RotateCw } from "lucide-react";
import type { DeviceMode } from "@/lib/browser-viewport";
import type { BoardCompare } from "../../hooks/useBoardCompare";
import { fixCount, saysOf, sureOf, type SizeRow } from "../../services/board-agent/board-compare-sizes";
import { boardCompareStore, type Side } from "../../services/board-agent/board-compare-store";

/** One page as Lotus saw it, from the top down. */
export function Picture({ side, alt }: { side: { page: { paper: string }; pictures: readonly string[] }; alt: string }) {
  return (
    <div className="board-compare-side" style={{ background: side.page.paper }}>
      {side.pictures.map((url, i) => (
        // `sync`: a page that lands on the stage must be there at once, not one white frame later.
        // eslint-disable-next-line @next/next/no-img-element -- an object URL, nothing for next/image to optimise
        <img key={url} src={url} alt={i === 0 ? alt : ""} draggable={false} decoding="sync" />
      ))}
    </div>
  );
}

/** The page at one size, or null when Lotus could not look at it. */
export function sideOf(result: NonNullable<BoardCompare["shown"]>["result"], row: SizeRow): Pick<Side, "pictures"> & { page: { paper: string; height?: number } } | null {
  if (row.design) return { page: { paper: result.code.page.paper }, pictures: result.code.pictures };
  const look = result.sizes.find((it) => it.mode === row.mode);
  return look?.page ? { page: look.page, pictures: look.pictures } : null;
}

/** How high a small page is, in screen pixels. */
const SEAT = 46;

/**
 * Every size as a small picture of the page itself: press one and it takes the stage. The empty seat is the one on
 * stage. A long page scrolls on its way: a small one shows its start. Then the one thing to do next.
 */
export function BoardCompareShelf({ shown, mode, top, open, ref, onFix, onAgain }: { shown: NonNullable<BoardCompare["shown"]>; mode: DeviceMode; top: number; open: boolean; ref: RefObject<HTMLDivElement | null>; onFix: () => void; onAgain: () => void }) {
  const { rows, result, busy, job } = shown;
  const total = fixCount(rows);
  return (
    <Panel position="bottom-center" className="board-shelf nodrag nopan" data-beside={open || undefined}>
      <div ref={ref} role="toolbar" aria-label="Sizes">
        {rows.map((row, i) => {
          const side = sideOf(result, row);
          const scale = SEAT / Math.max(row.h, row.w * 0.625);
          const state = busy ? "" : `, ${saysOf(row)}`;
          return (
            <button key={row.mode} type="button" className="board-mini" data-mode={row.mode} disabled={!row.read} aria-pressed={row.mode === mode} aria-label={`${row.name} ${row.w}${state}`} title={row.read ? `${row.name} ${row.w}  (${i + 1})` : "Lotus could not check this size"} onClick={() => boardCompareStore.show(job.id, row.mode, null)}>
              <span className="board-mini-seat" style={{ width: row.w * scale, height: row.h * scale, marginTop: SEAT - row.h * scale }}>
                {side ? (
                  <span className="board-mini-page" style={{ width: row.w, height: row.h, transform: `scale(${scale})`, borderRadius: 5 / scale, "--n": i } as CSSProperties}>
                    <span style={{ transform: `translateY(${row.mode === mode ? -top : 0}px)`, height: side.page.height }}><Picture side={side} alt="" /></span>
                    {busy ? <i className="board-compare-scan" /> : null}
                  </span>
                ) : null}
              </span>
              <span className="board-mini-name">{!busy && row.problems.length > 0 ? <i data-guess={sureOf(row) === 0 || undefined} /> : null}{row.name}</span>
            </button>
          );
        })}
      </div>
      <div role="toolbar" aria-label="Compare">
        {busy ? <span role="status">Checking…</span> : <>
          {total ? <button type="button" data-main onClick={onFix}>{total === 1 ? "Fix it" : "Fix all"}</button> : null}
          <button type="button" data-icon aria-label="Compare again" title="Compare again" onClick={onAgain}><RotateCw size={16} aria-hidden="true" /></button>
          <button type="button" data-main={total === 0 || undefined} onClick={() => boardCompareStore.hide()}>Done</button>
        </>}
      </div>
    </Panel>
  );
}
