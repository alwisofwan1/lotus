"use client";
import { useCallback, useRef, useState } from "react";
import { Sparkles, Loader2 } from "lucide-react";
import type { CanvasAppNav } from "./CanvasControlCluster";
import { CANVAS_SHEET_LISTBOX_ID, CanvasCommandSheet, sheetRowId } from "./CanvasCommandSheet";
import { useCanvasCommandSheet } from "../hooks/useCanvasCommandSheet";
import type { CanvasSessionRecord } from "../services/session-record";
import { LiveVoiceComposerRow } from "./LiveVoiceComposerRow";
import { NlBarDialogs } from "./NlBarDialogs";
import { VoiceToolTrace } from "./VoiceToolTrace";
import { NlComposerTargetChip } from "./NlComposerTargetChip";
import { useListeningFx, useListeningFxReset } from "../hooks/useListeningFx";
import { useVoiceInputSettings } from "../hooks/useVoiceInputSettings";
import { useManualDictationPolish } from "../services/voice/use-manual-dictation-polish";
import {
  VoiceSlot,
  VoiceTimer,
  VoiceWave,
  useListeningRow,
  useVoiceKeyLabel,
  LiveVoiceStrip,
  LiveVoiceSummary,
} from "@/modules/workspace-shell/components/composer-voice-parts";
import type { CanvasCommand, CanvasCommandResult } from "../services/commands/canvas-command";
import { describeMicError as describeMicErrorImpl } from "../services/voice/use-canvas-turn-voice-controller";
import { useCanvasNlCommandController } from "../services/voice/use-canvas-nl-command-controller";
import { isVoiceToolTraceEnabled } from "../services/voice/s2s-voice-tool-trace";
import type { CanvasCommandDeliveryEvent } from "../services/canvas-command-delivery";
import type { Edge, Node } from "@xyflow/react";
import { useDockedOccluder } from "../hooks/useDockedOccluder";
import { useNlAppNav } from "../hooks/useNlAppNav";
import { useNlBarStatus, useNlTrace } from "../hooks/useNlBarStatus";
import { useComposerTarget } from "../hooks/useComposerTarget";
import { useNlInputAutosize, useNlInputField } from "../hooks/useNlInputField";
import { useCanvasComposerVoice, useComposerSpeechGate } from "../hooks/useCanvasComposerVoice";

export const describeMicError = describeMicErrorImpl;

interface Props {
  /** Executes a resolved canvas command through the command center. */
  runCommand: (command: CanvasCommand) => CanvasCommandResult | void;
  /** Live canvas nodes — the pool for resolving focus/close targets by name. */
  nodes: Node[];
  /** Live canvas edges — used to ground the planner on existing diagrams (edit-in-place). */
  edges?: Edge[];
  /** Working directory for the NL parse model call. */
  cwd: string;
  /**
   * Press a session row in ⌘K. Threaded from the page rather than decided here: making a node for a
   * session is a board effect, and every surface has to route through the one dispatcher
   * (`plans/codecanvas-session-refactor/issues/03`).
   */
  onDispatchSession?: (session: CanvasSessionRecord) => void | Promise<void>;
  /** Injectable model caller (tests); defaults to the canvas agent runner. */
  callModel?: (prompt: string, schema?: Record<string, unknown>, options?: { signal?: AbortSignal }) => Promise<string>;
  /** Speaks a confirmation through the active TTS provider (voice feedback). Optional / no-op in
   *  tests. `language` tells the engine which voice family the text needs (e.g. "id"). */
  speak?: (text: string, opts?: { language?: string }) => void;
  /** Stops in-flight TTS (VoiceFeedback.stop) — called on barge-in: when the user starts a mic
   *  capture or submits a command that supersedes the previous turn's confirmation. */
  stopSpeaking?: () => void;
  /** Emits a transient visual delivery cue after an NL dispatch reaches an agent. */
  onCommandDelivery?: (event: CanvasCommandDeliveryEvent) => void;
  /** The app-effect channel: open projects + navigation callbacks that switch_project / open_page /
   *  new_project / close_project resolve against (voice's tool advertisement gates switch_project
   *  on `projects` being non-empty, fed by this same channel). The bar draws no navigation of its
   *  own: the Top Bar is the one place the project, Spaces and Dock controls live. */
  appNav?: CanvasAppNav;
}

/**
 * The natural-language command bar (Fase 1): type an intent ("create a terminal",
 * "focus Skye", "tell Rex to fix the bug") → the Bridge parses it → it runs through the
 * canonical command center / agent messaging. Safe actions apply immediately with a visible
 * trace; destructive ones (close) ask for confirmation first.
 */
export function CanvasNlCommandBar({ runCommand, nodes, edges, cwd, callModel, speak, stopSpeaking, onCommandDelivery, appNav, onDispatchSession }: Props) {
  // The app-effect channel: switch_project/open_page/new_project/close_project resolve against it.
  const appNavView = useNlAppNav(appNav);
  const { nav, projectRefs } = appNavView;
  const [text, setText] = useState("");
  // Voice runs in Auto by default. The remappable Command/Dictate hotkeys are explicit one-capture
  // overrides owned entirely by the turn controller; no hidden mode survives into later submissions.
  const [trace, setTrace] = useNlTrace();
  // Focus drives the engaged geometry AND freezes the hint rotation — the line must stop moving the
  // moment the user engages with the field.
  const [focused, setFocused] = useState(false);
  // The textarea's refs, its width and the "/" type-to-focus registration.
  const inputField = useNlInputField();
  const { inputRef, setInput, liveRowRef, focusInput } = inputField;
  const barRef = useRef<HTMLDivElement>(null);
  // Browser nodes clip their native WebView around this bar so it never covers the command surface.
  useDockedOccluder(barRef);
  // The listening-border FX and waveform: spectrum frames go to CSS vars, never React state.
  const listeningFx = useListeningFx();
  const { inputRowRef: fxInputRowRef, fxRef: fxRingRef } = listeningFx;

  const speechGate = useComposerSpeechGate(speak, stopSpeaking);

  const nl = useCanvasNlCommandController({
    nodes,
    edges,
    cwd,
    callModel,
    projects: projectRefs,
    activeProjectId: appNavView.activeProjectId,
    previousProjectId: appNavView.previousProjectId,
    runCommand,
    runApp: appNavView.runApp,
    speechGate,
    onCommandDelivery,
    setTrace,
    setText,
  });
  const { busy, progress, pending, clarify } = nl;

  const voice = useCanvasComposerVoice({
    nodes,
    cwd,
    callModel,
    getModelCaller: nl.getModelCaller,
    busy,
    submitQuery: nl.submitQuery,
    speechGate,
    appNav: appNavView,
    runCommand,
    onCommandDelivery,
    setTrace,
    text,
    setText,
    focusInput,
    onSpectrum: listeningFx.onSpectrum,
  });
  const { live, strip, stt, turnPhase, held, heldPrompt, cancelRecording, turnLive, liveSession } = voice;
  // The Composer Target: where Enter sends what is in the field now (see useComposerTarget).
  const { composerTarget, labelRef: targetLabelRef } = useComposerTarget({
    liveActive: live.active,
    recording: stt.recording,
    interim: stt.interim,
    text,
    captureRoute: voice.captureRoute,
    keptFor: voice.keptFor,
    nodes,
    hasCommandVerb: voice.hasCommandVerb,
  });
  // Typed Enter. It runs through the Push-to-Talk session, so a second Enter while the first is in
  // flight is refused — the same guard a spoken command uses.
  // Where the typed send in flight is going, read off the Composer Target at Enter (the field is
  // empty by the time it lands). Shown as "Sending to <name>…" while an agent or terminal write is out.
  const [sendingTo, setSendingTo] = useState<string | null>(null);
  const { submitTyped, voiceOpen } = voice;
  const { noteSend } = liveSession;
  const submit = useCallback(() => {
    if (!text.trim() || busy) return;
    noteSend();
    // Refused while another turn is open. Say why — the text stays for the next Enter.
    if (submitTyped(text)) return setSendingTo(targetLabelRef.current);
    setTrace({
      text: voiceOpen ? "Voice input is still running — stop or cancel it (Esc) first." : "Still working on the last command — try again in a moment.",
      tone: "error",
    });
  }, [busy, noteSend, setTrace, submitTyped, targetLabelRef, text, voiceOpen]);
  // Enter in the empty bar sends a Held Prompt, Escape clears it (ADR-0064). A refusal says why.
  const actOnHeldPrompt = useCallback((action: () => { ok: true } | { ok: false; reason: string }) => {
    const outcome = action();
    if (!outcome.ok) setTrace({ text: outcome.reason, tone: "error" });
  }, [setTrace]);
  const { polish: showPolish } = useVoiceInputSettings();
  const manualPolish = useManualDictationPolish({
    text,
    blocked: busy || live.active || stt.starting || stt.recording || stt.transcribing,
    build: voice.buildDictationText,
    setText,
  });

  useListeningFxReset(listeningFx, stt.recording);

  // The listening row (Push-to-Talk, the shared voice parts): while the mic is open or the words are
  // being transcribed, the heard words replace the field — typed text first, the live words after.
  const { listening, settling, voiceRow, heard, waveInline, waveTrailing } = useListeningRow(turnPhase, stt.interim, text);
  const pushToTalkKey = useVoiceKeyLabel("push-to-talk");
  const liveVoiceKey = useVoiceKeyLabel("live-voice");
  // Recording only: while the mic is still opening, ⌘Enter has no turn to finish yet.
  // The field leaves while the row shows; the caret goes with it and comes back after.
  const inputMultiline = useNlInputAutosize(inputField, { voiceRow, focused, text });

  // ⌘K, merged in (2026-08-28). The command sheet reads THIS bar's text as its query and hangs
  // above the input row — there is no second input and no second catalog any more. `nav` is the
  // same app-effect channel the NL/voice intents resolve against, so a row and a spoken command
  // reach the identical code path.
  const sheet = useCanvasCommandSheet({
    query: text,
    nodes,
    nav,
    runCommand,
    onDispatchSession,
    // The escape hatch row: hand the raw words to the pipeline the bar has always used.
    onSend: () => { void submit(); },
    onClearQuery: () => setText(""),
    // A live voice session replaces the input outright, and a submit in flight is already
    // consuming the query — in both the sheet has nothing to act on. `busy` is excluded on purpose: it is the parse round-trip, and closing the sheet
    // mid-parse would yank the list out from under a user who is still reading it.
    enabled: !live.active && !pending && !clarify,
    onInvoke: () => {
      // ⌘K from a live voice session ends it first: the shortcut must never be a no-op, and the
      // bar it targets does not exist until the session closes.
      if (live.active) live.stop();
      inputRef.current?.focus();
    },
  });

  // The one line the bar says: a status, or the rotating hint built from this board.
  const { isError, heldPromptNote, placeholder, placeholderTone, hintSlotRef } = useNlBarStatus({
    trace,
    busy,
    progress,
    typedSending: voice.typedSending,
    sendingTo,
    voiceRow,
    heldPrompt,
    recording: stt.recording,
    transcribing: stt.transcribing,
    nodes,
    projectRefs,
    activeProjectId: appNavView.activeProjectId,
    focused,
    text,
    dialogOpen: !!pending || !!clarify,
    liveActive: live.active,
  });

  return (
    <div
      ref={barRef}
      className="canvas-nl-bar nodrag nopan nowheel"
      data-canvas-delivery-source="nl-command"
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        manualPolish.cancel();
        if (turnLive) {
          e.stopPropagation();
          cancelRecording();
        } else if (heldPrompt) {
          e.preventDefault();
          e.stopPropagation();
          actOnHeldPrompt(voice.clearHeldPrompt);
        }
      }}
    >
      <NlBarDialogs barRef={barRef} nl={nl} trace={trace} isError={isError} setTrace={setTrace} runCommand={runCommand} nav={nav} />
      {/* Visually-hidden live region for non-error status/results (the visible form is the placeholder);
          keeps screen readers announcing them with no visible chrome. */}
      {!pending && (stt.recording || stt.transcribing || heldPromptNote || (trace && !isError)) && (
        <span className="canvas-nl-sr" role="status" aria-live="polite">
          {stt.recording
            ? stt.interim || "Listening…"
            : stt.transcribing
              ? "Transcribing…"
              : heldPromptNote ?? trace?.text}
        </span>
      )}
      {live.active && voice.voiceToolTrace && isVoiceToolTraceEnabled() && (
        <VoiceToolTrace trace={voice.voiceToolTrace} copyState={voice.voiceDiagnosticsCopyState} onCopy={voice.copyVoiceDiagnostics} />
      )}
      {/* The ⌘K sheet. A child of the bar rather than a fixed overlay: .canvas-nl-bar is already a
          flex column whose children stack above the input row (the confirm and alert rows use the
          same slot), so the sheet tracks the bar's width and position for free —
          and it can never drift away from the input it belongs to. */}
      {sheet.open && (
        <CanvasCommandSheet
          items={sheet.items}
          activeIndex={sheet.activeIndex}
          query={text}
          grouped={sheet.grouped}
          sendTarget={composerTarget?.label}
          onHover={sheet.setActiveIndex}
          onRun={sheet.run}
        />
      )}
      {/* The Live Voice strip, attached above the input row while a session runs (ticket 09). */}
      {live.active ? (
        <LiveVoiceStrip turns={strip.turns} provider={live.providerName} startedAt={liveSession.startedAt} />
      ) : null}
      <div
        ref={fxInputRowRef}
        className="canvas-nl-input-row"
        data-voice={stt.recording ? "recording" : stt.transcribing ? "transcribing" : undefined}
        data-multiline={inputMultiline ? "true" : undefined}
        data-target={composerTarget || live.active ? "true" : undefined}
      >
        {/* Listening-border FX: a masked hairline ring whose arcs light up with the live voice spectrum
            (written to CSS vars by onSpectrum) + an unmasked box-shadow halo. Pointer-transparent
            overlay — never intercepts input. Both children are single static-layer elements: no nested
            rotor, no CSS transform animation — the WKWebView-safe shape (see canvas-nl-listening-fx.css). */}
        <div className="canvas-nl-fx" ref={fxRingRef} aria-hidden="true">
          <span className="canvas-nl-fx-halo" />
          <span className="canvas-nl-fx-ring" />
        </div>
        {live.active ? (
          <LiveVoiceComposerRow
            phase={live.phase}
            agentSpeaking={live.agentSpeaking}
            health={live.health}
            error={live.error}
            // End ALWAYS returns to the default bar (even from an error) — no dead-end. Retry only
            // re-opens on error. Both are stable (useCanvasComposerVoice), so the memoised row skips renders.
            onEnd={voice.endLive}
            onRetry={voice.retryLive}
            micMuted={live.micMuted}
            onToggleMic={voice.toggleLiveMic}
            ending={live.ending}
            working={live.working}
          />
        ) : (
          <>
            {composerTarget ? (
              <NlComposerTargetChip target={composerTarget} listening={listening} onCancel={cancelRecording} />
            ) : null}
            {/* The visible prompt copy. It lives here rather than in ::placeholder because a
                ::placeholder cannot be animated — the textarea keeps its real placeholder attribute
                for assistive tech and CSS paints that transparent. Pointer-transparent, and hidden
                outright once the user types so no ghost text sits behind their words. */}
            <div
              className="canvas-nl-hint"
              data-empty={text || voiceRow ? "false" : "true"}
              data-tone={placeholderTone}
              aria-hidden="true"
            >
              <span className="canvas-nl-hint-slot" ref={hintSlotRef}>
                <span className="canvas-nl-hint-line" data-phase="hold" />
                <span className="canvas-nl-hint-line" data-phase="in" />
              </span>
            </div>
            {voiceRow ? (
              <p
                ref={liveRowRef}
                className="ws-composer-live canvas-nl-live-row"
                data-settling={settling ? "true" : undefined}
                tabIndex={-1}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
              >
                {text.trim() ? <span className="ws-composer-live-typed">{text.trim()} </span> : null}
                {heard ? (
                  <span className="ws-composer-live-heard">{heard}</span>
                ) : waveInline ? (
                  <VoiceWave />
                ) : (
                  <span className="ws-composer-live-hint">
                    {turnPhase === "starting" ? "Opening the mic…" : settling ? "Transcribing…" : "Listening…"}
                  </span>
                )}
              </p>
            ) : (
              <textarea
                ref={setInput}
                className="canvas-nl-input"
                aria-label="Natural-language command"
                placeholder={placeholder}
                data-tone={placeholderTone}
                value={text}
                rows={1}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onChange={(e) => {
                  manualPolish.cancel();
                  setText(e.target.value);
                }}
                // Combobox semantics: this textarea is the input half, the sheet is the listbox half,
                // and focus never moves between them. Without aria-activedescendant a screen reader
                // would announce nothing as the arrow keys walk the rows.
                role="combobox"
                aria-expanded={sheet.open}
                aria-controls={CANVAS_SHEET_LISTBOX_ID}
                aria-autocomplete="list"
                aria-activedescendant={
                  sheet.open && sheet.items[sheet.activeIndex] ? sheetRowId(sheet.items[sheet.activeIndex].id) : undefined
                }
                onKeyDown={(e) => {
                  // The sheet gets first refusal on every key and reports whether it consumed one.
                  // Enter is why this ordering is not optional: with the sheet open it runs the
                  // active row, and the prose behind it must NOT also be submitted.
                  if (sheet.handleKeyDown(e)) return;
                  // Enter submits; Shift+Enter inserts a newline (multiline compose).
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    manualPolish.cancel();
                    if (heldPrompt && !text.trim()) {
                      liveSession.noteSend();
                      actOnHeldPrompt(voice.sendHeldPrompt);
                    }
                    else void submit();
                  }
                }}
                disabled={busy}
              />
            )}
            {showPolish && text.trim() && !voiceRow && !stt.recording && !stt.transcribing && !stt.starting && (
              <button
                type="button"
                className="canvas-nl-icon"
                aria-label={manualPolish.polishing ? "Cancel text polish" : "Polish text"}
                title={manualPolish.polishing ? "Cancel text polish" : "Polish text — preserve meaning"}
                disabled={busy}
                onClick={() => manualPolish.polishing ? manualPolish.cancel() : void manualPolish.polish()}
              >
                {manualPolish.polishing ? <Loader2 size={15} className="canvas-nl-spin" /> : <Sparkles size={15} />}
              </button>
            )}
            {/* No keyboard-hint chip here: the slot's tooltips name ⌥⇧Space and ⌘⇧U, and Settings →
                Hotkeys lists the rest. The slot is the shared one (ticket 08): mic always, Live Voice
                while the field is empty, Send once there is text. */}
            <span className="canvas-nl-voice-actions">
              {waveTrailing ? <VoiceWave settled={settling} /> : null}
              {listening ? <VoiceTimer /> : null}
              <VoiceSlot
                voice={{
                  phase: turnPhase,
                  interim: stt.interim,
                  onToggle: voice.onMic,
                  onCancel: cancelRecording,
                  hotkey: pushToTalkKey,
                  // Not "unavailable" while the provider list is still loading: that would flash on every mount.
                  available: stt.available || Boolean(stt.checking),
                  held,
                }}
                liveVoice={{ hotkey: liveVoiceKey, onStart: voice.toggleLive }}
                empty={!text.trim()}
                sheetOpen={sheet.open}
                canSend={!!text.trim() && !busy}
                onSend={() => {
                  manualPolish.cancel();
                  void submit();
                }}
              />
            </span>
          </>
        )}
      </div>
      {liveSession.summary && !live.active ? (
        <LiveVoiceSummary text={liveSession.summary} onDismiss={liveSession.dismissSummary} />
      ) : null}
    </div>
  );
}
