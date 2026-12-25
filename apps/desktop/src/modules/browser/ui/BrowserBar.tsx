"use client";

import { ChevronLeft, ChevronRight, CircleAlert, Ellipsis, MousePointerClick } from "lucide-react";
import { useState, type CSSProperties, type ReactNode, type Ref } from "react";

import { ReloadIcon } from "@/components/icons/ReloadIcon";
import { useAriaKeyShortcuts, useFormatShortcut } from "@/lib/hooks/useShortcutLabel";
import type { BrowserReader } from "@/lib/tauri/browser-preview";
import { isAgentSlot } from "../domain/preview-tabs";
import type { NativePage } from "../native/use-native-page";
import { StepsButton } from "./AgentSteps";
import { CompareButton } from "./BeforeAfter";
import { BrowserAddress, useCommandBar } from "./BrowserAddress";
import { BrowserAgentEye, type BrowserAgent } from "./BrowserAgentControl";
import { BrowserFindField } from "./BrowserFindField";
import type { PageActions } from "./use-page-actions";

/** The agent's colour, for the button it pressed. */
function agentTone(doing: { color: string } | null): CSSProperties | undefined {
  return doing ? ({ "--agent": doing.color } as CSSProperties) : undefined;
}

/** ⌘F: `turn` grows each time, to select the field's text again; `words` are what it starts with. */
export interface Finding {
  turn: number;
  words: string;
}

interface BrowserBarProps {
  slot: string;
  url: string | null;
  root?: string;
  native: NativePage;
  actions: PageActions;
  agent: BrowserAgent;
  reader?: BrowserReader;
  allSizes: boolean;
  finding: Finding | null;
  onFind: (words: string) => void;
  onFindDone: () => void;
  picking: boolean;
  onPick: (on: boolean) => void;
  /** The page's problems, on a page worth reading. */
  problems: ReactNode;
  extra?: ReactNode;
  tuning: boolean;
  onTune: () => void;
  /** The view strip, when it takes the bar's place. */
  strip: ReactNode;
  barRef: Ref<HTMLFormElement>;
  moreRef: Ref<HTMLButtonElement>;
}

export function BrowserBar({ slot, url, root, native, actions, agent, reader, allSizes, finding, onFind, onFindDone, picking, onPick, problems, extra, tuning, onTune, strip, barRef, moreRef }: BrowserBarProps) {
  const keyLabel = useFormatShortcut();
  const ariaKeys = useAriaKeyShortcuts();
  const { page, waiting, error, device } = native;
  const { failed } = actions;
  const { stalled } = page;
  const busy = page.loading && !stalled;
  const commands = useCommandBar(url, page, actions, slot, onFind);
  const [reloadTurns, setReloadTurns] = useState(0);
  const step = agent.doing?.verb;
  const tone = agentTone(agent.doing);
  const asking = page.dialog !== null;
  return (
    <form
      ref={barRef}
      className="chat-stage-bar"
      aria-label="Preview address"
      // The page waits for an answer: a move from the bar would leave it waiting.
      inert={asking}
      data-asking={asking ? "" : undefined}
      onSubmit={(event) => {
        event.preventDefault();
        // The question's own keys answer it; the address is not there.
        if (!asking) commands.submit();
      }}
    >
      {strip || (
        <>
          <button type="button" className="chat-stage-nav" aria-label="Back" disabled={!url} data-agent={step === "back" || undefined} style={tone} onClick={actions.back}>
            <ChevronLeft size={15} aria-hidden />
          </button>
          <button type="button" className="chat-stage-nav" aria-label="Forward" disabled={!url} data-agent={step === "forward" || undefined} style={tone} onClick={actions.forward}>
            <ChevronRight size={15} aria-hidden />
          </button>
          {/* Always shown, beside Back and Forward, as in Canvas (mockups/browser-unified-bar.html, B + C2). */}
          <button
            type="button"
            className="chat-stage-nav"
            aria-label={busy ? "Loading" : "Reload"}
            title={stalled ? "The page did not finish loading. Load it again" : busy ? "Loading…" : "Reload"}
            data-busy={busy || undefined}
            data-agent={step === "reload" || undefined}
            style={tone}
            disabled={!url || busy}
            onClick={() => {
              setReloadTurns((n) => n + 1);
              actions.reload();
            }}
          >
            <ReloadIcon size={15} turn={reloadTurns} />
          </button>
          {finding ? (
            <BrowserFindField slot={slot} pageKey={page.here ?? url} focusTurn={finding.turn} initialQuery={finding.words} onClose={onFindDone} />
          ) : (
            <BrowserAddress slot={slot} url={url} root={root} page={page} device={device} actions={actions} commands={commands} doing={agent.doing} allSizes={allSizes} />
          )}
          {/* One red chip for what did not happen (#370); Retry does it again. */}
          {(failed || stalled || (url && error)) && (
            <button
              type="button"
              className="chat-stage-chip chat-stage-failed"
              aria-live="polite"
              title={failed ? `Could not ${failed.what}. Try again` : "The page did not load. Load it again"}
              onClick={() => (failed ? failed.retry() : actions.reload())}
            >
              <CircleAlert size={12} aria-hidden />
              {failed ? `Couldn't ${failed.what}` : "Couldn't load"} · <b>Retry</b>
            </button>
          )}
          <CompareButton slot={slot} url={page.here ?? url} />
          {reader?.kind === "workspace" && <StepsButton slot={slot} />}
          <button
            type="button"
            className="chat-stage-nav chat-stage-pick"
            aria-label={picking ? "Stop picking" : "Pick elements"}
            aria-pressed={picking}
            aria-keyshortcuts={ariaKeys("⌘⇧C")}
            title={picking ? "Picking · Esc to stop" : `Pick elements · ${keyLabel("⌘⇧C")}`}
            data-on={picking || undefined}
            disabled={!url}
            onClick={() => onPick(!picking)}
          >
            <MousePointerClick size={14} aria-hidden />
          </button>
          {problems}
          {/* In its own tab the agent needs no leave: there the human takes over. */}
          {reader && agent.enabled && !isAgentSlot(slot) && <BrowserAgentEye agent={agent} reader={reader} ready={!waiting && !error} />}
          {extra}
          <button ref={moreRef} type="button" className="chat-stage-nav" aria-label="View and more" aria-expanded={tuning} title="Viewport, zoom and more" data-on={tuning || undefined} disabled={!url} onClick={onTune}>
            <Ellipsis size={15} aria-hidden />
          </button>
        </>
      )}
    </form>
  );
}
