"use client";

// The steps of an agent, in place of the page (mockups/browser-agent-steps.html, option A): one
// big picture, a row of small ones. The native browser steps aside, as it does for before / after.

import { ChevronLeft, ChevronRight, ListVideo, Pause, Play } from "lucide-react";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";

import type { AgentStep } from "@/lib/tauri/browser-agent-steps";
import { fixAsk, inRun, runsUnderRows, stepSays, stoppedAt, took, type StepRun } from "../domain/agent-steps";
import { agentSlot } from "../domain/preview-tabs";
import type { TimelineRow } from "../domain/timeline";
import { hideSteps, newestRun, noteNewestRun, showSteps, useAgentSteps, useShownRun, useStepPicture } from "../view-model/agent-steps-store";
import { BrowserAgentChip, type BrowserAgentDoing } from "./BrowserAgentControl";
import { TurnActionsContext } from "./ChatTurnActions";
import "@/styles/agent-steps.css";

const PLAY_MS = 1100;
/** Room around the big picture. */
const PAD = 14;
const TELL_WIDTH = 262;
/** The chip stays this long after a step: the next one often comes right after. */
const LINGER_MS = 4000;

export function AgentSteps({ slot, working, onAsk }: { slot: string; working: boolean; onAsk?: (text: string) => void }) {
  const run = useShownRun(slot);
  const all = useAgentSteps(run ? slot : null);
  const steps = useMemo(() => (run ? inRun(all, run) : []), [all, run]);
  return run && steps.length > 0 ? <Viewer key={run.from} slot={slot} run={run} at={run.at} steps={steps} live={working && run.to === null} onAsk={onAsk} /> : null;
}

function Viewer({ slot, run, at, steps, live, onAsk }: { slot: string; run: StepRun; at: string | null; steps: AgentStep[]; live: boolean; onAsk?: (text: string) => void }) {
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;
  const found = at === null ? last : steps.findIndex((step) => step.id === at);
  // The look at a result goes when the agent moves on: what is newest now took its place.
  const index = found < 0 ? last : found;
  const step = steps[index];

  const show = (to: number) => {
    const next = Math.max(0, Math.min(last, to));
    showSteps(slot, run, live && next === last ? null : steps[next].id);
  };
  const go = (to: number) => {
    setPlaying(false);
    show(to);
  };
  const play = () => {
    if (!playing && index === last) show(0);
    setPlaying(!playing);
  };
  const next = useRef(() => {});
  useEffect(() => {
    next.current = () => (index >= last ? setPlaying(false) : show(index + 1));
  });
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => next.current(), PLAY_MS);
    return () => clearInterval(timer);
  }, [playing]);
  useEffect(() => root.current?.focus({ preventScroll: true }), []);

  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowRight") go(index + 1);
    else if (event.key === "ArrowLeft") go(index - 1);
    else if (event.key === "Escape") hideSteps(slot);
    else if (event.key === " " && !(event.target as Element).closest("button")) play();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div ref={root} className="as" role="region" aria-label="Steps in the browser" tabIndex={-1} onKeyDown={onKey}>
      <div className="as-strip">
        <button type="button" className="as-ic" aria-label="Previous step" title="Previous step (←)" disabled={index === 0} onClick={() => go(index - 1)}><ChevronLeft size={15} aria-hidden /></button>
        <button type="button" className="as-ic" aria-label={playing ? "Pause" : "Play the steps"} title={playing ? "Pause (space)" : "Play the steps (space)"} disabled={steps.length < 2} onClick={play}>
          {playing ? <Pause size={14} aria-hidden /> : <Play size={14} aria-hidden />}
        </button>
        <button type="button" className="as-ic" aria-label="Next step" title="Next step (→)" disabled={index === last} onClick={() => go(index + 1)}><ChevronRight size={15} aria-hidden /></button>
        <span className="as-says" aria-live={playing ? "off" : "polite"} title={stepSays(step)}><b>{step.verb}</b> {step.object}</span>
        <span className="as-count">{index + 1} of {steps.length}</span>
        <button type="button" className="as-done" onClick={() => hideSteps(slot)}>{live ? "Back to live" : "Done"}</button>
      </div>
      <Shot slot={slot} step={step} n={index + 1} onAsk={onAsk} />
      <div className="as-film">
        {steps.map((it, i) => <Cell key={it.id} slot={slot} step={it} n={i + 1} on={i === index} onPick={() => go(i)} />)}
      </div>
    </div>
  );
}

function Cell({ slot, step, n, on, onPick }: { slot: string; step: AgentStep; n: number; on: boolean; onPick: () => void }) {
  const url = useStepPicture(slot, step);
  const cell = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (on) cell.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [on]);
  return (
    <button ref={cell} type="button" className="as-cell" aria-current={on ? "step" : undefined} title={stepSays(step)} onClick={onPick}>
      <span className="as-th">
        {/* eslint-disable-next-line @next/next/no-img-element -- an object URL, nothing for next/image to optimise */}
        {url && <img src={url} alt="" draggable={false} />}
        {step.failed && <span className="as-badge">Failed</span>}
      </span>
      <span className="as-cap"><em>{n}</em> {step.verb}</span>
      <span className="as-cap">{step.object}</span>
    </button>
  );
}

/** The big picture, where the step landed on it, and why it failed. */
function Shot({ slot, step, n, onAsk }: { slot: string; step: AgentStep; n: number; onAsk?: (text: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const url = useStepPicture(slot, step);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [size, setSize] = useState<{ url: string; width: number; height: number } | null>(null);
  const [asked, setAsked] = useState<string | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setRoom({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The last picture's size until this one is read: the marks do not jump.
  const k = size ? Math.max(0, Math.min((room.width - 2 * PAD) / size.width, (room.height - 2 * PAD) / size.height)) : 0;
  const [width, height] = size ? [size.width * k, size.height * k] : [0, 0];
  const [left, top] = [(room.width - width) / 2, (room.height - height) / 2];
  const mark = url && size && step.target ? { left: left + step.target.x * width, top: top + step.target.y * height, width: step.target.width * width, height: step.target.height * height } : null;
  const tell: CSSProperties = mark
    ? {
        left: Math.max(8, Math.min(mark.left + mark.width / 2 - TELL_WIDTH / 2, room.width - TELL_WIDTH - 8)),
        // Above it when there is room, else under it, and never out of the box.
        ...(mark.top > 130 ? { bottom: room.height - mark.top + 14 } : { top: Math.min(mark.top + mark.height + 14, Math.max(8, room.height - 130)) }),
      }
    : { left: Math.max(8, (room.width - TELL_WIDTH) / 2), top: Math.max(8, room.height / 2 - 60) };

  return (
    <div ref={box} className="as-big">
      {url && (
        // eslint-disable-next-line @next/next/no-img-element -- an object URL, nothing for next/image to optimise
        <img
          className="as-shot"
          src={url}
          alt={`The page: ${stepSays(step)}`}
          draggable={false}
          onLoad={(event) => setSize({ url, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          style={{ left, top, width, height }}
        />
      )}
      {!step.picture && !step.failed && <p className="as-none">No picture of this step</p>}
      {mark && <span className="as-target" data-bad={step.failed ? "" : undefined} style={{ left: mark.left - 3, top: mark.top - 3, width: mark.width + 6, height: mark.height + 6 }} />}
      <span className="as-cur" data-on={mark && !step.failed ? "" : undefined} style={mark ? { transform: `translate(${mark.left + mark.width * 0.62}px, ${mark.top + mark.height * 0.55}px)` } : undefined} aria-hidden>
        <svg viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.6L9.6 19z" /></svg>
      </span>
      {step.secret && !step.failed && <span className="as-hid"><span>Lotus does not keep it</span></span>}
      {step.failed && (
        <div className="as-tell" style={tell}>
          <b>{step.failed}</b>
          <p>{step.agent} stopped after {took(step.ms)}.</p>
          {onAsk && (
            <button
              type="button"
              className="as-done"
              disabled={asked === step.id}
              onClick={() => {
                setAsked(step.id);
                onAsk(fixAsk(step, n));
              }}
            >
              {asked === step.id ? "In your message" : `Ask ${step.agent} to fix it`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── The ways in ────────────────────────────────────────────────────────────

/** Which row each run goes under, for the runs that used the browser. */
export function useStepRows(slot: string | null, rows: readonly TimelineRow[]): ReadonlyMap<string, { run: StepRun; steps: AgentStep[] }> {
  const all = useAgentSteps(slot);
  const from = useMemo(() => rows.findLast((row) => row.kind === "user")?.at ?? null, [rows]);
  useEffect(() => {
    if (slot) noteNewestRun(slot, from);
  }, [slot, from]);
  return useMemo(() => {
    const under = new Map<string, { run: StepRun; steps: AgentStep[] }>();
    if (all.length === 0) return under;
    for (const [row, run] of runsUnderRows(rows)) {
      const steps = inRun(all, run);
      if (steps.length > 0) under.set(row, { run, steps });
    }
    return under;
  }, [all, rows]);
}

/** One quiet line under the reply. */
export function StepsRow({ slot, run, steps, live }: { slot: string; run: StepRun; steps: AgentStep[]; live: boolean }) {
  const actions = useContext(TurnActionsContext);
  const on = useShownRun(slot)?.from === run.from;
  const stopped = stoppedAt(steps);
  const failed = steps.filter((step) => step.failed).length;
  const open = () => {
    actions?.preview?.(agentSlot(slot));
    showSteps(slot, run, live ? null : steps[stopped > 0 ? stopped - 1 : 0].id);
  };
  return (
    <div className="chat-row">
      <button type="button" className="as-row" aria-pressed={on} onClick={open}>
        <span>
          {live ? (
            <><b>Step {steps.length}</b> in the browser · {stepSays(steps[steps.length - 1])}</>
          ) : stopped > 0 ? (
            <><b>Stopped at step {stopped}</b> in the browser</>
          ) : (
            <><b>{steps.length === 1 ? "1 step" : `${steps.length} steps`}</b> in the browser{failed > 0 ? ` · ${failed} failed` : ` · ${took(steps.reduce((sum, step) => sum + step.ms, 0))}`}</>
          )}
        </span>
        <span>{on ? "Showing" : "View"}</span>
      </button>
    </div>
  );
}

/** The agent's chip in the bar; a click shows the steps so far. */
export function AgentStepsChip({ slot, doing }: { slot: string; doing: BrowserAgentDoing | null }) {
  const steps = useAgentSteps(slot);
  const [last, setLast] = useState(doing);
  if (doing && doing !== last) setLast(doing);
  useEffect(() => {
    if (doing || !last) return;
    const timer = setTimeout(() => setLast(null), LINGER_MS);
    return () => clearTimeout(timer);
  }, [doing, last]);
  const count = inRun(steps, newestRun(slot)).length;
  const now = doing ?? (last && count > 0 ? { ...last, verb: `step ${count}` } : null);
  return <BrowserAgentChip doing={now} onOpen={count > 0 ? () => showSteps(slot, newestRun(slot), null) : undefined} />;
}

/** In a Code pane's bar, where no reply can hold the line. */
export function StepsButton({ slot }: { slot: string }) {
  const steps = useAgentSteps(slot);
  const on = useShownRun(slot) !== null;
  if (steps.length === 0) return null;
  return (
    <button type="button" className="chat-stage-nav" aria-label="Steps of the agent" aria-pressed={on} title="What the agent did here" data-on={on || undefined} onClick={() => (on ? hideSteps(slot) : showSteps(slot, newestRun(slot), null))}>
      <ListVideo size={14} aria-hidden />
    </button>
  );
}
