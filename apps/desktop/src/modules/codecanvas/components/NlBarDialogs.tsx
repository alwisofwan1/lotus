"use client";
import { useCallback, type RefObject } from "react";
import { Settings, TerminalSquare, X } from "lucide-react";
import type { CanvasAppNav } from "./CanvasControlCluster";
import type { CanvasCommand, CanvasCommandResult } from "../services/commands/canvas-command";
import { summarizeResolutions } from "../services/canvas-nl-command";
import type { CanvasNlCommandController } from "../services/voice/use-canvas-nl-command-controller";
import { useAlertPlacement } from "../hooks/useAlertPlacement";
import type { NlBarTrace } from "../hooks/useNlBarStatus";

interface Props {
  barRef: RefObject<HTMLDivElement | null>;
  /** The NL command controller: the pending confirm, the clarify question, the provider notice. */
  nl: CanvasNlCommandController;
  trace: NlBarTrace | null;
  isError: boolean;
  setTrace: (trace: NlBarTrace | null) => void;
  runCommand: (command: CanvasCommand) => CanvasCommandResult | void;
  nav: CanvasAppNav | undefined;
}

/**
 * The rows the bar raises above its input: confirm a destructive command, pick between ambiguous
 * targets, an error alert, and the model-provider notice with its recovery action.
 */
export function NlBarDialogs({
  barRef,
  nl,
  trace,
  isError,
  setTrace,
  runCommand,
  nav,
}: Props) {
  const { pending, clarify, providerNotice, applyPending, cancelPending, cancelClarify, dismissProviderNotice, onClarifyPick } = nl;
  const alertPlacement = useAlertPlacement(barRef, isError || !!providerNotice, trace);

  const recoverProvider = useCallback(async () => {
    if (!providerNotice) return;
    if (providerNotice.kind !== "cli-auth") {
      nav?.onOpenSettings();
      dismissProviderNotice();
      return;
    }

    let copied = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText("claude /login");
        copied = true;
      } catch {
        // Clipboard access can be blocked by the host. The terminal is still a useful recovery path.
      }
    }
    runCommand({ kind: "create-node", nodeType: "terminal", focus: true });
    dismissProviderNotice();
    setTrace({
      text: copied ? "Login command copied. Paste it in the new terminal." : "Terminal opened. Run claude /login to sign in.",
      tone: "ok",
    });
  }, [dismissProviderNotice, nav, providerNotice, runCommand, setTrace]);

  return (
    <>
      {pending && (
        <div className="canvas-nl-confirm" role="alertdialog" aria-label="Confirm destructive command">
          <span className="canvas-nl-confirm-text">{summarizeResolutions(pending).trace}?</span>
          <button
            type="button"
            className="canvas-nl-confirm-yes"
            onClick={() => {
              applyPending();
            }}
          >
            Confirm
          </button>
          <button
            type="button"
            className="canvas-nl-confirm-no"
            onClick={() => {
              cancelPending();
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {/* Conversational repair (Option C): an ambiguous target asks which node instead of dead-ending.
          Reuses the confirm chrome; each candidate is a pick that re-runs the pending intent. */}
      {!pending && clarify && (
        <div className="canvas-nl-confirm" role="alertdialog" aria-label="Disambiguate target">
          <span className="canvas-nl-confirm-text">{clarify.question}</span>
          {clarify.candidates.map((c) => (
            <button key={c.id} type="button" className="canvas-nl-confirm-yes" onClick={() => void onClarifyPick(c.id)}>
              {c.label}
            </button>
          ))}
          <button type="button" className="canvas-nl-confirm-no" onClick={cancelClarify}>
            Cancel
          </button>
        </div>
      )}
      {/* Errors get a dedicated minimal alert (role=alert), placed above the bar when there's room and
          beside it when there isn't. Non-error feedback rides in the input placeholder below. */}
      {!pending && isError && trace && !providerNotice && (
        <div className="canvas-nl-alert" data-placement={alertPlacement} role="alert">
          {trace.text}
        </div>
      )}
      {!pending && providerNotice && (
        <div className="canvas-nl-alert canvas-nl-provider-notice" data-placement={alertPlacement} role="alert">
          <span className="canvas-nl-provider-notice__copy">
            <strong>{providerNotice.title}</strong>
            <span>{providerNotice.detail}</span>
          </span>
          <button
            type="button"
            className="canvas-nl-provider-notice__action"
            aria-label={providerNotice.kind === "cli-auth" ? "Copy login command and open terminal" : "Open model settings"}
            onClick={() => void recoverProvider()}
          >
            {providerNotice.kind === "cli-auth" ? <TerminalSquare size={13} aria-hidden /> : <Settings size={13} aria-hidden />}
            {providerNotice.kind === "cli-auth" ? "Open login terminal" : "Open settings"}
          </button>
          <button
            type="button"
            className="canvas-nl-provider-notice__dismiss"
            aria-label="Dismiss provider notice"
            onClick={dismissProviderNotice}
          >
            <X size={13} aria-hidden />
          </button>
        </div>
      )}
    </>
  );
}
