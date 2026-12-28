"use client";
import type { CSSProperties, RefObject } from "react";
import { Panel } from "@xyflow/react";
import { ArrowDownToLine, PencilLine, RotateCw } from "lucide-react";
import type { DeviceMode } from "@/lib/browser-viewport";
import type { BoardCompare } from "../../hooks/useBoardCompare";
import { fixCount, saysOf, sureOf, type SizeRow } from "../../services/board-agent/board-compare-sizes";
import { PHASE_SAYS } from "../../services/board-agent/board-build";
import type { SizeStage } from "../../hooks/useSizeDesign";
import { BoardPageFrame } from "./BoardPageFrame";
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
  if (row.state === "hover") return result.hover && result.hover.code;
  if (row.own) return { page: { paper: result.code.page.paper }, pictures: result.code.pictures };
  const look = result.sizes.find((it) => it.mode === row.mode);
  return look?.page ? { page: look.page, pictures: look.pictures } : null;
}

/** The design for the size on the stage, and what one can do with it. */
export interface SizeActs {
  stageOf: (mode: DeviceMode) => SizeStage;
  /** Null when nothing can be asked now. */
  onDesign: (() => void) | null;
  onDiscard: () => void;
  onAdd: () => void;
  /** Why it cannot go to the project now. */
  blocked: string | null;
}

/** How high a small page is, in screen pixels. */
const SEAT = 46;

/**
 * Every size as a small picture of the page itself: press one and it takes the stage. The empty seat is the one on
 * stage. A long page scrolls on its way: a small one shows its start. Then the one thing to do next.
 */
export function BoardCompareShelf({ shown, mode, top, open, ref, acts, onFix, onAgain }: { acts: SizeActs; shown: NonNullable<BoardCompare["shown"]>; mode: DeviceMode; top: number; open: boolean; ref: RefObject<HTMLDivElement | null>; onFix: () => void; onAgain: () => void }) {
  const { result, busy, building, job } = shown;
  const rows = shown.rows.filter((row) => row.state === "rest");
  const over = shown.rows.find((row) => row.state === "hover");
  const total = fixCount(shown.rows);
  const now = rows.find((row) => row.mode === mode);
  const stage = acts.stageOf(mode).state;
  const { phase, name } = job.view;
  return (
    <Panel position="bottom-center" className="board-shelf nodrag nopan" data-beside={open || undefined}>
      <div ref={ref} role="toolbar" aria-label="Sizes">
        {rows.map((row, i) => {
          const side = sideOf(result, row);
          const scale = SEAT / Math.max(row.h, row.w * 0.625);
          // Its dot also stands for the mouse on it.
          const bad = [row, ...(over?.mode === row.mode ? [over] : [])].filter((it) => it.problems.length > 0);
          const drawn = acts.stageOf(row.mode);
          const fresh = drawn.state === "draw" || drawn.state === "ready";
          const state = `${busy ? "" : `, ${saysOf(row)}${bad.some((it) => it === over) ? `, hover ${saysOf(over!)}` : ""}`}${drawn.state === "draw" ? ", design on its way" : drawn.state === "ready" ? ", new design" : ""}`;
          return (
            <button key={row.mode} type="button" className="board-mini" data-mode={row.mode} disabled={!row.read} aria-pressed={row.mode === mode} aria-label={`${row.name} ${row.w}${state}`} title={row.read ? `${row.name} ${row.w}  (${i + 1})` : "Lotus could not check this size"} onClick={() => boardCompareStore.show(job.id, row.mode, null)}>
              <span className="board-mini-seat" style={{ width: row.w * scale, height: row.h * scale, marginTop: SEAT - row.h * scale }}>
                {side ? (
                  <span className="board-mini-page" style={{ width: row.w, height: row.h, transform: `scale(${scale})`, borderRadius: 5 / scale, "--n": i } as CSSProperties}>
                    <span style={{ transform: `translateY(${row.mode === mode ? -top : 0}px)`, height: side.page.height }}>{drawn.state === "ready" && row.mode !== mode ? <BoardPageFrame html={drawn.html} title="" /> : <Picture side={side} alt="" />}</span>
                    {busy ? <i className="board-compare-scan" /> : null}
                  </span>
                ) : null}
              </span>
              <span className="board-mini-name">{fresh ? <i data-new /> : !busy && bad.length > 0 ? <i data-guess={bad.every((it) => sureOf(it) === 0) || undefined} /> : null}{row.name}</span>
            </button>
          );
        })}
      </div>
      <div role="toolbar" aria-label="Compare">
        {building ? <>
          <span role="status">{PHASE_SAYS[phase](name)}{phase === "sent" || phase === "working" ? "…" : ""}</span>
          <button type="button" onClick={() => boardCompareStore.hide()}>Done</button>
        </> : busy ? <span role="status">Checking…</span> : stage === "draw" ? <>
          <span role="status">Drawing…</span>
          <button type="button" onClick={acts.onDiscard}>Stop</button>
        </> : stage === "ready" ? <>
          <button type="button" data-main disabled={acts.blocked !== null} title={acts.blocked ?? undefined} onClick={acts.onAdd}><ArrowDownToLine size={15} aria-hidden="true" />Add to project</button>
          <button type="button" data-icon aria-label="Draw another one" title="Draw another one" disabled={!acts.onDesign} onClick={() => acts.onDesign?.()}><RotateCw size={16} aria-hidden="true" /></button>
          <button type="button" onClick={acts.onDiscard}>Discard</button>
        </> : <>
          {now?.own === false && stage === "none" && !total ? <button type="button" data-new disabled={!acts.onDesign} title={acts.onDesign ? undefined : "The agent is on something else"} onClick={() => acts.onDesign?.()}><PencilLine size={15} aria-hidden="true" />Design this size</button> : null}
          {now?.own === false && stage === "none" && total ? <button type="button" data-icon data-new aria-label="Design this size" title="Design this size" disabled={!acts.onDesign} onClick={() => acts.onDesign?.()}><PencilLine size={16} aria-hidden="true" /></button> : null}
          {total ? <button type="button" data-main onClick={onFix}>{total === 1 ? "Fix it" : "Fix all"}</button> : null}
          <button type="button" data-icon aria-label="Compare again" title="Compare again" onClick={onAgain}><RotateCw size={16} aria-hidden="true" /></button>
          <button type="button" data-main={total === 0 || undefined} onClick={() => boardCompareStore.hide()}>Done</button>
        </>}
      </div>
    </Panel>
  );
}
