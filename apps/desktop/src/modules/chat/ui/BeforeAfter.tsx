"use client";

// Before / after of a page, in place of the page (mockups/browser-before-after.html, option A). The
// native browser steps aside: both sides are pictures.

import { ChevronsLeftRight, SquareSplitHorizontal } from "lucide-react";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

import type { TimelineRow } from "../domain/timeline";
import { pagePath, seenChanges, undoAsk, type Box, type PageChange } from "../domain/page-proof";
import { hideProof, showProof, useLatestProof, useProofs, useShownProof, type PageProof, type Shot } from "../view-model/page-proof-store";
import { hideSteps } from "../view-model/agent-steps-store";
import { TurnActionsContext } from "./ChatTurnActions";
import "@/styles/before-after.css";

const GLIDE_MS = 260;
const EDGE = 78;

/** Notes one by one, then everything nobody asked for behind one mark. */
interface Stop {
  key: string;
  mark: string;
  label: string;
  extra: boolean;
  /** Indexes into the changes: a click steps through them. */
  at: number[];
}
function stopsOf(changes: readonly PageChange[]): Stop[] {
  const notes = changes.flatMap((change, i) => (change.n === null ? [] : [{ key: `n${change.n}`, mark: String(change.n), label: change.name, extra: false, at: [i] }]));
  const extras = changes.flatMap((change, i) => (change.n === null ? [i] : []));
  return extras.length === 0 ? notes : [...notes, { key: "extra", mark: "!", label: extras.length === 1 ? "Not in your notes" : `${extras.length} not in your notes`, extra: true, at: extras }];
}

const px = (box: Box, k: number, grow = 0): CSSProperties => ({ left: box.x * k - grow, top: box.y * k - grow, width: box.width * k + 2 * grow, height: box.height * k + 2 * grow });

export function BeforeAfter({ slot, onAsk }: { slot: string; onAsk?: (text: string) => void }) {
  const proof = useShownProof(slot);
  return proof?.after ? <Compare key={proof.id} proof={proof} after={proof.after} onAsk={onAsk} /> : null;
}

function Compare({ proof, after, onAsk }: { proof: PageProof; after: NonNullable<PageProof["after"]>; onAsk?: (text: string) => void }) {
  const { before, changes, slot } = proof;
  const stops = useMemo(() => stopsOf(changes), [changes]);
  // Opens on the first change, so the difference is there at once.
  const [at, setAt] = useState<number | null>(() => {
    const first = changes.findIndex((change) => change.says !== "");
    return first < 0 ? null : first;
  });
  const first = useRef(at);
  const [width, setWidth] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const x = useRef(50);
  const glide = useRef(0);

  // Straight to the DOM: a drag must not render the marks on every frame.
  const move = useCallback((to: number) => {
    x.current = Math.max(0, Math.min(100, to));
    const el = canvas.current;
    if (!el) return;
    el.style.setProperty("--x", `${x.current}%`);
    line.current?.setAttribute("aria-valuenow", String(Math.round(x.current)));
    const left = (x.current / 100) * el.clientWidth;
    el.toggleAttribute("data-left", left < EDGE);
    el.toggleAttribute("data-right", el.clientWidth - left < EDGE);
  }, []);
  const glideTo = useCallback(
    (to: number) => {
      cancelAnimationFrame(glide.current);
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return move(to);
      const [from, start] = [x.current, performance.now()];
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / GLIDE_MS);
        move(from + (to - from) * (1 - (1 - t) ** 3));
        if (t < 1) glide.current = requestAnimationFrame(step);
      };
      glide.current = requestAnimationFrame(step);
    },
    [move],
  );
  useEffect(() => () => cancelAnimationFrame(glide.current), []);

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const [kBefore, kAfter] = [width / before.page.width, width / after.page.width];
  const scaleOf = (change: PageChange) => (change.side === "before" ? kBefore : kAfter);

  const aim = useCallback(
    (index: number, smooth: boolean) => {
      const change = changes[index];
      const box = change?.boxes[0];
      const w = canvas.current?.clientWidth ?? 0;
      if (!box || !w) return;
      const k = w / (change.side === "before" ? before : after).page.width;
      // The line stops in the middle of the change, so both sides of it show.
      glideTo((((box.x + box.width / 2) * k) / w) * 100);
      scroll.current?.scrollTo?.({ top: box.y * k - 160, behavior: smooth ? "smooth" : "auto" });
    },
    [changes, before, after, glideTo],
  );
  const goTo = (index: number) => {
    setAt(index);
    aim(index, true);
  };
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || width === 0) return;
    opened.current = true;
    move(100);
    if (first.current !== null) aim(first.current, false);
    line.current?.focus({ preventScroll: true });
  }, [width, aim, move]);

  const close = useCallback(() => hideProof(slot), [slot]);
  const onKey = (event: KeyboardEvent) => {
    const step = { ArrowLeft: -4, ArrowRight: 4 }[event.key];
    if (event.key === "Escape") close();
    else if (step && event.target === line.current) move(x.current + step);
    else if (event.key === "Home" && event.target === line.current) glideTo(0);
    else if (event.key === "End" && event.target === line.current) glideTo(100);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  // Drag anywhere on the picture, not only on the line.
  const follow = (event: PointerEvent) => {
    const box = canvas.current!.getBoundingClientRect();
    move(((event.clientX - box.left) / box.width) * 100);
  };
  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button > 0 || (event.target as Element).closest("button, .ba-pop")) return;
    cancelAnimationFrame(glide.current);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    follow(event);
    line.current?.focus({ preventScroll: true });
  };

  const open = at === null ? null : changes[at];
  const popBox = open?.n === null ? open.boxes[0] : null;
  return (
    <div className="ba" role="region" aria-label="Before and after" onKeyDown={onKey}>
      <div className="ba-strip">
        <div className="ba-stops">
          {stops.map((stop) => {
            const now = stop.at.indexOf(at ?? -1);
            const quiet = !stop.extra && changes[stop.at[0]].says === "";
            return (
              <button
                key={stop.key}
                type="button"
                className="ba-stop"
                aria-pressed={now >= 0}
                data-quiet={quiet || undefined}
                title={quiet ? "This looks the same as before" : stop.at.length === 1 ? changes[stop.at[0]].says : "Click again for the next one"}
                onClick={() => goTo(stop.at[(now + 1) % stop.at.length])}
              >
                <span className="ba-num" data-extra={stop.extra || undefined}>{stop.mark}</span>
                {stop.label}
                {quiet && <span className="ba-same">no change</span>}
              </button>
            );
          })}
        </div>
        <span className="ba-hint">Drag, or ← →</span>
        <button type="button" className="ba-done" onClick={close}>Done</button>
      </div>
      <div ref={scroll} className="ba-scroll">
        <div
          ref={canvas}
          className="ba-canvas"
          style={{ height: width ? Math.max(before.page.height * kBefore, after.page.height * kAfter) : undefined }}
          onPointerDown={onDown}
          onPointerMove={(event) => event.currentTarget.hasPointerCapture?.(event.pointerId) && follow(event)}
        >
          <Side shot={before} alt="The page before" />
          <div className="ba-after">
            <Side shot={after} alt="The page after" />
          </div>
          {changes.map((change, i) =>
            change.boxes.map((box, j) => (
              <span key={`${i}:${j}`}>
                <span className="ba-outline" data-extra={change.n === null || undefined} data-on={i === at || undefined} style={px(box, scaleOf(change), 3)} />
                {j === 0 && change.says && (
                  <button
                    type="button"
                    className="ba-pin"
                    data-extra={change.n === null || undefined}
                    aria-label={change.n === null ? `Not in your notes: ${change.name}` : `Note ${change.n}: ${change.name}`}
                    title={change.says}
                    style={{ left: Math.max(2, Math.min((box.x + box.width) * scaleOf(change) - 9, width - 26)), top: Math.max(2, box.y * scaleOf(change) - 13) }}
                    onClick={() => goTo(i)}
                  >
                    {change.n ?? "!"}
                  </button>
                )}
              </span>
            )),
          )}
          <div ref={line} className="ba-line" role="slider" tabIndex={0} aria-label="Before and after" aria-valuemin={0} aria-valuemax={100} aria-valuenow={50}>
            <span className="ba-grip"><ChevronsLeftRight size={15} aria-hidden /></span>
            <span className="ba-labels" aria-hidden>
              <span>Before</span>
              <span>After</span>
            </span>
          </div>
          {open && popBox && <Extra change={open} box={popBox} k={scaleOf(open)} width={width} height={Math.max(before.page.height * kBefore, after.page.height * kAfter)} title={proof.only ? "You did not ask for this" : "Not in your notes"} onUndo={onAsk && (() => onAsk(undoAsk(open, proof.url)))} />}
        </div>
      </div>
    </div>
  );
}

function Side({ shot, alt }: { shot: Shot; alt: string }) {
  return (
    <div className="ba-side" style={{ backgroundColor: shot.page.paper || undefined }}>
      {shot.pictures.map((url, i) => (
        // eslint-disable-next-line @next/next/no-img-element -- an object URL, nothing for next/image to optimise
        <img key={url} src={url} alt={i === 0 ? alt : ""} draggable={false} />
      ))}
    </div>
  );
}

const POP = 232;
/** Room for the box with a few lines in it. */
const POP_TALL = 150;
function Extra({ change, box, k, width, height, title, onUndo }: { change: PageChange; box: Box; k: number; width: number; height: number; title: string; onUndo?: () => void }) {
  const [asked, setAsked] = useState(false);
  const [top, under, right] = [box.y * k, (box.y + box.height) * k + 14, (box.x + box.width) * k + 22];
  const left = Math.max(8, Math.min(box.x * k, width - POP - 8));
  // Beside the change, else under it, else over it: the end of the page must not cut it off.
  const style: CSSProperties =
    right + POP + 8 <= width
      ? { left: right, top: Math.max(8, Math.min(top - 10, height - POP_TALL)) }
      : under + POP_TALL <= height
        ? { left, top: under }
        : top > POP_TALL
          ? { left, bottom: `calc(100% - ${top - 14}px)` }
          : { left, top: Math.max(8, top + 14) };
  return (
    <div className="ba-pop" style={style}>
      <b>{title}</b>
      <p>{change.name}: {change.says}{change.boxes.length > 1 ? ` · ${change.boxes.length} places` : ""}</p>
      {onUndo && (
        <button
          type="button"
          className="ba-done"
          disabled={asked}
          onClick={() => {
            setAsked(true);
            onUndo();
          }}
        >
          {asked ? "In your message" : "Ask to undo"}
        </button>
      )}
    </div>
  );
}

/** In the browser's bar, while there is something to compare on this page. */
export function CompareButton({ slot, url }: { slot: string; url: string | null }) {
  const proof = useLatestProof(slot, url);
  const on = useShownProof(slot) !== null;
  if (!proof && !on) return null;
  return (
    <button type="button" className="chat-stage-nav" aria-label="Before and after" aria-pressed={on} title="Before / after" data-on={on || undefined} onClick={() => {
        hideSteps(slot);
        if (on || !proof) hideProof(slot);
        else showProof(proof);
      }}>
      <SquareSplitHorizontal size={14} aria-hidden />
    </button>
  );
}

/** Which row each proof goes under: the last of the turn its message started. */
export function useProofRows(rows: readonly TimelineRow[]): ReadonlyMap<string, PageProof> {
  const proofs = useProofs();
  return useMemo(() => {
    const under = new Map<string, PageProof>();
    for (const proof of proofs) {
      if (!proof.after || !proof.message) continue;
      const from = rows.findIndex((row) => row.kind === "user" && row.clientRequestId === proof.message);
      if (from < 0) continue;
      const next = rows.findIndex((row, i) => i > from && row.kind === "user");
      const last = rows[(next < 0 ? rows.length : next) - 1];
      under.set(last.id, proof);
    }
    return under;
  }, [proofs, rows]);
}

/** One quiet line under the reply. */
export function ProofRow({ proof }: { proof: PageProof }) {
  const actions = useContext(TurnActionsContext);
  const on = useShownProof(proof.slot)?.id === proof.id;
  const seen = seenChanges(proof.changes);
  const where = pagePath(proof.url);
  if (seen.length === 0) {
    return (
      <div className="chat-row">
        <div className="ba-row" role="status">
          <span><b>No visible change</b> on {where}</span>
        </div>
      </div>
    );
  }
  const extras = seen.filter((change) => change.n === null).length;
  return (
    <div className="chat-row">
      <button
        type="button"
        className="ba-row"
        aria-pressed={on}
        title={where}
        onClick={() => {
          actions?.preview?.(proof.slot, proof.url);
          hideSteps(proof.slot);
          showProof(proof);
        }}
      >
        <span>
          <b>{seen.length === 1 ? "1 change" : `${seen.length} changes`}</b>
          {extras > 0 && ` · ${extras} not in your notes`}
        </span>
        <span className="ba-row-end">{on ? "Showing" : "Compare"}</span>
      </button>
    </div>
  );
}
