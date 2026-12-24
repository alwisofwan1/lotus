"use client";

// All sizes, in place of the page (mockups/browser-all-sizes.html, option A): the page on a phone, a
// tablet and a desktop, one scroll for all three. The columns are pictures: the native browser steps
// aside, as it does for before / after. A click on a caption opens the live page at that size.

import { ChevronLeft, ChevronRight, MonitorSmartphone, X } from "lucide-react";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { VIEWPORT_PRESETS, type DeviceMode } from "@/lib/browser-viewport";
import { runsUnderRows } from "../domain/agent-steps";
import { columnWidths, fitAsk, fixWord, misfitSays, placeAt, problemsOf, rowOfTime, SIZES, stopsOf, topAt, type SizedPage, type SizeProblem } from "../domain/page-sizes";
import { chatOfSlot } from "../domain/preview-tabs";
import type { TimelineRow } from "../domain/timeline";
import { hideSizes, openSizes, showSizes, sizesAgain, sizesAsked, useShownSizes, useSizeChecks, useSizesBusy, type SizeCheck, type SizedShot } from "../view-model/page-sizes-store";
import { TurnActionsContext } from "./ChatTurnActions";
import "@/styles/all-sizes.css";

const PAD = 14;
/** The caption under a column. */
const CAPTION = 27;
const ARROW_STEP = 60;

interface AllSizesProps {
  slot: string;
  agentName: string;
  onAsk?: (text: string) => void;
  /** The live page at this size. */
  onOpen: (mode: DeviceMode) => void;
}

export function AllSizes({ slot, ...rest }: AllSizesProps) {
  const check = useShownSizes(slot);
  return check ? <Viewer key={check.id} slot={slot} check={check} {...rest} /> : null;
}

/** One column as laid out: `k` is picture pixels per page pixel, `max` how far it scrolls. */
interface Column {
  mode: DeviceMode;
  shot: SizedShot;
  k: number;
  view: number;
  max: number;
  stops: number[];
}

function Viewer({ slot, check, agentName, onAsk, onOpen }: AllSizesProps & { check: SizeCheck }) {
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const layers = useRef(new Map<DeviceMode, HTMLElement>());
  const frames = useRef(new Map<DeviceMode, HTMLElement>());
  /** The one scroll place of all three. */
  const place = useRef(0);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [at, setAt] = useState(0);
  const [asked, setAsked] = useState(false);
  const { shots, state } = check;

  const problems = useMemo(() => problemsOf(Object.fromEntries(SIZES.flatMap((mode) => (shots[mode] ? [[mode, shots[mode].page]] : [])))), [shots]);
  const index = Math.min(at, Math.max(0, problems.length - 1));
  const problem = problems.at(index) ?? null;
  const widths = columnWidths(room.width - 2 * PAD);
  const glass = Math.max(0, room.height - 2 * PAD - CAPTION);
  const columns = useMemo(() => {
    const read = SIZES.flatMap((mode) => (shots[mode] ? [{ mode, shot: shots[mode] }] : []));
    const stops = stopsOf(read.map(({ shot }) => shot.page));
    const wide = columnWidths(room.width - 2 * PAD);
    return read.map(({ mode, shot }, i): Column => {
      const k = wide[mode] / shot.page.width;
      const view = Math.min(glass / k, shot.page.height);
      return { mode, shot, k, view, max: Math.max(0, shot.page.height - view), stops: stops[i] };
    });
  }, [shots, room.width, glass]);

  // Straight to the DOM: a wheel must not render on every tick.
  const paint = useCallback(() => {
    for (const { mode, k, max, stops } of columns) {
      const layer = layers.current.get(mode);
      if (layer) layer.style.transform = `translateY(${-Math.min(max, topAt(stops, place.current)) * k}px)`;
    }
  }, [columns]);
  /** The page with the most left to scroll leads; the others follow it, part by part. */
  const move = useCallback(
    (by: number) => {
      const lead = columns.reduce<Column | null>((most, it) => (!most || it.max > most.max ? it : most), null);
      if (!lead || lead.max === 0) return;
      const top = Math.min(topAt(lead.stops, place.current), lead.max) + by / lead.k;
      place.current = placeAt(lead.stops, Math.max(0, Math.min(lead.max, top)));
      paint();
    },
    [columns, paint],
  );
  const aim = useCallback(
    ({ mode, misfit }: SizeProblem) => {
      const column = columns.find((it) => it.mode === mode);
      if (!column) return;
      const { stops, max, view } = column;
      const top = misfit.boxes[0].y;
      // A page that fits whole stays still; the others go to the part it is in.
      place.current = max > 0 ? placeAt(stops, Math.max(0, Math.min(max, top - view * 0.42))) : Math.floor(placeAt(stops, Math.min(top, stops[stops.length - 1])));
      paint();
      frames.current.get(mode)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    },
    [columns, paint],
  );

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(paint, [paint]);
  // Opens on the first problem, once all three are read.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || state !== "done" || room.width === 0) return;
    opened.current = true;
    if (problems[0]) aim(problems[0]);
  }, [state, room.width, problems, aim]);
  useEffect(() => root.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      // Sideways: the row of columns scrolls by itself in a narrow Preview.
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      move(event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [move]);

  const go = (to: number) => {
    const next = Math.max(0, Math.min(problems.length - 1, to));
    if (!problems[next]) return;
    setAt(next);
    aim(problems[next]);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight") go(index + 1);
    else if (event.key === "ArrowLeft") go(index - 1);
    else if (event.key === "ArrowDown") move(ARROW_STEP);
    else if (event.key === "ArrowUp") move(-ARROW_STEP);
    else if (event.key === "Escape") hideSizes(slot);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const ask = () => {
    const url = columns[0]?.shot.page.url;
    if (!onAsk || !url) return;
    setAsked(true);
    sizesAsked(slot, url);
    onAsk(fitAsk(problems, url));
  };
  const open = (mode: DeviceMode) => {
    onOpen(mode);
    hideSizes(slot);
  };

  return (
    <div ref={root} className="al" role="region" aria-label="All sizes" tabIndex={-1} onKeyDown={onKey}>
      <div className="al-strip">
        {state === "done" && problem ? (
          <>
            <button type="button" className="al-ic" aria-label="Previous problem" title="Previous problem (←)" disabled={index === 0} onClick={() => go(index - 1)}><ChevronLeft size={15} aria-hidden /></button>
            <button type="button" className="al-ic" aria-label="Next problem" title="Next problem (→)" disabled={index === problems.length - 1} onClick={() => go(index + 1)}><ChevronRight size={15} aria-hidden /></button>
            <span className="al-says" aria-live="polite" title={problem.misfit.name}><b>{misfitSays(problem.misfit)}</b> · {VIEWPORT_PRESETS[problem.mode].label}</span>
            <span className="al-count">{index + 1} of {problems.length}</span>
            {onAsk && <button type="button" className="al-ask" disabled={asked} onClick={ask}>{asked ? "In your message" : `Ask ${agentName === "Agent" ? "the agent" : agentName} to fix ${fixWord(problems.length)}`}</button>}
          </>
        ) : (
          <span className="al-says" role="status">
            {state === "done" ? <b>All 3 sizes fit</b> : state === "failed" ? <><b>Lotus could not read this page</b> at every size</> : "Looking at the page at 3 sizes…"}
          </span>
        )}
        {state === "failed" && <button type="button" className="al-ask" onClick={() => openSizes(slot)}>Try again</button>}
        <button type="button" className="al-done" onClick={() => hideSizes(slot)}>Done</button>
      </div>
      <div ref={stage} className="al-stage">
        {SIZES.map((mode) => {
          const column = columns.find((it) => it.mode === mode);
          const { label, width } = VIEWPORT_PRESETS[mode];
          const mine = problems.filter((it) => it.mode === mode);
          return (
            <div key={mode} className="al-col" style={{ width: widths[mode] }} ref={(el) => void (el ? frames.current.set(mode, el) : frames.current.delete(mode))}>
              <div className="al-glass" data-reading={(!column && state === "reading") || undefined} style={{ height: column ? column.view * column.k : glass, background: column?.shot.page.paper || undefined }}>
                {column && (
                  <div className="al-layer" ref={(el) => void (el ? layers.current.set(mode, el) : layers.current.delete(mode))}>
                    {column.shot.pictures.map((url, i) => (
                      // eslint-disable-next-line @next/next/no-img-element -- an object URL, nothing for next/image to optimise
                      <img key={url} src={url} alt={i === 0 ? `The page on ${label.toLowerCase()}` : ""} draggable={false} />
                    ))}
                    {mine.map((it) => <Marks key={`${it.misfit.kind}${it.misfit.selector}`} problem={it} page={column.shot.page} k={column.k} on={it === problem} />)}
                  </div>
                )}
              </div>
              <button type="button" className="al-cap" title="Open at this size" onClick={() => open(mode)}>
                <b>{label}</b>
                <span>{width}</span>
                {column && <i data-bad={mine.length > 0 || undefined}>{mine.length === 0 ? "Fits" : mine.length === 1 ? "1 problem" : `${mine.length} problems`}</i>}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Marks({ problem, page, k, on }: { problem: SizeProblem; page: SizedPage; k: number; on: boolean }) {
  return problem.misfit.boxes.map((box, i) => {
    // What sticks out ends just past the edge, so its mark is open on that side.
    const width = Math.min(box.x + box.width, page.width + 20) - box.x;
    return <span key={i} className="al-mark" data-on={(on && i === 0) || undefined} style={{ left: box.x * k - 3, top: box.y * k - 3, width: width * k + 6, height: box.height * k + 6 }} />;
  });
}

// ── The ways in ────────────────────────────────────────────────────────────

/** What the browser around it must know. `other`: another viewer took the page's place. */
export function useSizesView(slot: string, working: boolean, other: boolean): { shown: boolean; busy: boolean } {
  const shown = useShownSizes(slot) !== null;
  const busy = useSizesBusy(slot);
  useEffect(() => {
    if (other) hideSizes(slot);
  }, [other, slot]);
  const worked = useRef(working);
  useEffect(() => {
    if (worked.current && !working) void sizesAgain(slot);
    worked.current = working;
  }, [working, slot]);
  return { shown, busy };
}

/** In the address, as the chip of one size is. */
export function AllSizesChip({ slot, onAuto }: { slot: string; onAuto: () => void }) {
  if (useShownSizes(slot) === null) return null;
  return (
    <button
      type="button"
      className="chat-stage-chip"
      title="Back to Auto"
      onClick={() => {
        onAuto();
        hideSizes(slot);
      }}
    >
      <MonitorSmartphone size={12} aria-hidden />
      All sizes
      <X className="chat-stage-chip-x" size={10} aria-hidden />
    </button>
  );
}

/** The newest check of each turn goes under its last row. */
export function useSizeRows(slot: string | null, rows: readonly TimelineRow[]): ReadonlyMap<string, SizeCheck> {
  const checks = useSizeChecks();
  return useMemo(() => {
    const under = new Map<string, SizeCheck>();
    const mine = checks.filter((check) => chatOfSlot(check.slot) === slot && check.state === "done");
    if (mine.length === 0) return under;
    const runs = runsUnderRows(rows);
    for (const check of mine) {
      const row = rowOfTime(runs, check.at);
      if (row) under.set(row, check);
    }
    return under;
  }, [checks, slot, rows]);
}

/** One quiet line under the reply. */
export function SizesRow({ check }: { check: SizeCheck }) {
  const actions = useContext(TurnActionsContext);
  const on = useShownSizes(check.slot)?.id === check.id;
  const count = Object.values(check.shots).reduce((sum, shot) => sum + shot.page.misfits.length, 0);
  return (
    <div className="chat-row">
      <button
        type="button"
        className="al-row"
        aria-pressed={on}
        onClick={() => {
          actions?.preview?.(check.slot);
          showSizes(check);
        }}
      >
        <span><b>3 sizes</b> · {count === 0 ? "all fit" : count === 1 ? "1 problem" : `${count} problems`}</span>
        <span>{on ? "Showing" : "View"}</span>
      </button>
    </div>
  );
}
