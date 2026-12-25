"use client";
import type { CSSProperties } from "react";
import { Play, Terminal } from "lucide-react";
import type { RunnerVisualIdentity } from "../../services/runner-visual-identity";
import type { AgentWakeStep } from "../../hooks/useAgentWake";

export interface CanvasDormantAgentCardProps {
  name: string;
  identity: RunnerVisualIdentity;
  step: NonNullable<AgentWakeStep>;
  /** The last thing the agent said, read from the runner's own transcript. */
  preview?: string | null;
  loadingPreview?: boolean;
  onResume: () => void;
  /** The card has faded out over the running terminal. */
  onGone: () => void;
}

/**
 * An agent node that has a conversation but no process (mockups/canvas-resume.html, A).
 *
 * It is what a node looks like when a board is reopened: nothing runs until someone asks for it
 * (`services/session-dormancy.ts`). After Resume it stays, so the pane is not an empty terminal while
 * the CLI starts. The conversation's title is in the pane header, so it is not repeated here.
 */
export function CanvasDormantAgentCard({ name, identity, step, preview, loadingPreview = false, onResume, onGone }: CanvasDormantAgentCardProps) {
  const { mark, brand } = identity;
  // The reply is markdown; its quotes and bold marks are noise in one plain paragraph.
  const said = preview?.replace(/`|\*\*/g, "").trim();
  return (
    <div
      className="canvas-dormant-card"
      data-testid="dormant-agent-card"
      data-step={step}
      data-brand={brand}
      aria-hidden={step === "awake" || undefined}
      onAnimationEnd={(event) => { if (event.target === event.currentTarget && step === "awake") onGone(); }}
    >
      <div className="canvas-dormant-orb" aria-hidden>
        <svg viewBox="0 0 84 84">
          <circle cx="42" cy="42" r="41" />
          <circle className="canvas-dormant-arc" cx="42" cy="42" r="41" pathLength={100} />
        </svg>
        {mark.kind === "logo" ? (
          <span className="canvas-dormant-mark" data-logo={mark.fullColor ? "full" : "mask"} style={{ "--dormant-logo": `url("${mark.src}")` } as CSSProperties} />
        ) : (
          <span className="canvas-dormant-mark">{mark.kind === "glyph" ? mark.value : <Terminal strokeWidth={1.6} />}</span>
        )}
      </div>
      <p className="canvas-dormant-state" role="status">{step === "asleep" ? `${name} is asleep` : `Waking ${name}…`}</p>
      {loadingPreview ? (
        <p className="canvas-dormant-preview" data-loading="true" aria-label="Reading the last reply" />
      ) : (
        <p className="canvas-dormant-preview">{said || "This conversation is saved. Pick it up where you left off."}</p>
      )}
      <button type="button" className="canvas-dormant-resume" onClick={onResume} disabled={step !== "asleep"}>
        <Play aria-hidden /> Resume
      </button>
    </div>
  );
}
