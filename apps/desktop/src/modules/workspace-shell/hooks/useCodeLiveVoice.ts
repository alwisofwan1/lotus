"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LiveVoiceStripState } from "@/modules/voice-core/live-voice-strip";
import type { VoiceLiveTools } from "@/modules/voice-core/voice-adapter";
import { S2S_LIVE_VOICE_END_POLICY } from "@/modules/codecanvas/services/voice/s2s-auto-end-policy";
import { useCommandBarLiveVoice, type CommandBarLiveVoice } from "@/modules/codecanvas/services/voice/use-command-bar-live-voice";
import { useLiveVoiceStripRecorder } from "@/modules/codecanvas/services/voice/use-live-voice-strip-recorder";
import { useVoiceAssistant } from "@/modules/voice-core/assistant/use-voice-assistant";
import { getAssistantSettings } from "@/modules/voice-core/assistant/assistant-settings";
import { useLiveVoiceAgentFollowUp } from "@/modules/voice-core/live-voice-agent-follow-up";
import {
  codeLiveVoiceContextKey,
  createCodeLiveVoiceTools,
  executeCodeLiveVoiceTool,
  type CodeLiveVoiceDeps,
} from "../services/code-live-voice-tools";

export interface CodeLiveVoice {
  live: CommandBarLiveVoice;
  /** The conversation so far, for the strip above the composer. Starts empty with each session. */
  strip: LiveVoiceStripState;
  /** What the session advertises, and the executor it calls — the Code Voice Adapter's `liveTools`. */
  liveTools: VoiceLiveTools;
  /** Why the last session closed by itself, when the user did not ask (the time cap). */
  endNote?: string;
}

/**
 * Live Voice in Code (plans/composer-voice-ux ticket 10): the Voice Core session, unchanged, with the
 * Code tools acting on the panes. The session reducer, Speaker Queue, reconnect and auto-end are the
 * ones Canvas runs; only the tools and the instructions are Code's.
 */
export function useCodeLiveVoice({
  assistantCwd,
  ...input
}: Omit<CodeLiveVoiceDeps, "pendingClose"> & {
  /** The local folder the assistant brain works in; null = no brain (a remote folder has none). */
  assistantCwd?: string | null;
}): CodeLiveVoice {
  // One "Close …?" at a time, kept across renders until it is answered.
  const pendingClose = useRef<string | null>(null);
  // One "Should I send it?" at a time, the same way.
  const pendingSend = useRef<{ paneId: string; text: string } | null>(null);
  // The follow-up is made below with the session; a delivered message reaches it through this.
  const noteSentRef = useRef<(agent: { id: string; name: string }) => void>(() => {});
  const deps: CodeLiveVoiceDeps = {
    ...input,
    send: async (paneId, text) => {
      const outcome = await input.send(paneId, text);
      const name = input.getPanes().find((pane) => pane.id === paneId)?.name;
      if (outcome.ok && name) noteSentRef.current({ id: paneId, name });
      return outcome;
    },
    pendingClose,
    pendingSend,
    confirmMode: () => getAssistantSettings().confirm,
  };
  const { strip, recordTranscript, recordTool, recordNote, noteTurn, reset } = useLiveVoiceStripRecorder();
  // The session is made below; a late result reaches it through this.
  const sayRef = useRef<(text: string) => void>(() => {});
  const assistant = useVoiceAssistant(assistantCwd, (notice) => {
    recordNote(notice.line, notice.ok);
    sayRef.current(notice.say);
  });
  // Deps are fresh closures every render; a tool call acts on the panes as they are when it runs.
  const depsRef = useRef(deps);
  useEffect(() => {
    depsRef.current = deps;
  });

  // The provider is told again only when what it is told changes, not on every render. Built from
  // THIS render's deps: the ref is only updated after render, so it would describe the panes as they
  // were one render ago — and the render after has the same key, so a spawned agent was never told.
  const contextKey = codeLiveVoiceContextKey(deps);
  const { decorate, handles, execute: executeAssistant } = assistant;
  const advertised = useMemo(
    () => {
      const tools = createCodeLiveVoiceTools(deps);
      return { ...tools, ...decorate(tools) };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt on what the tools say, keyed above
    [contextKey, decorate],
  );
  const execute = useCallback(
    (call: { callId: string; name: string; args: Record<string, unknown> }) =>
      recordTool(call, () => (handles(call.name) ? executeAssistant(call) : executeCodeLiveVoiceTool(call, depsRef.current))),
    [recordTool, handles, executeAssistant],
  );
  const onConciergeAction = useCallback((_action: unknown, call: { callId: string; name: string; args: Record<string, unknown> }) => execute(call), [execute]);
  const liveTools = useMemo<VoiceLiveTools>(
    () => ({ instructions: advertised.instructions, tools: advertised.tools, execute }),
    [advertised, execute],
  );

  const [endNote, setEndNote] = useState<string | undefined>();
  const advertisedTools = useMemo(() => [...advertised.tools], [advertised]);
  const session = useCommandBarLiveVoice({
    instructions: liveTools.instructions,
    realtimeTools: advertisedTools,
    onTranscript: recordTranscript,
    onConciergeAction,
    autoEndPolicy: S2S_LIVE_VOICE_END_POLICY,
    // The time cap is the one end the user did not ask for, so it says why.
    onAutoEnd: (reason, message) => setEndNote(reason === "max-duration" ? message : undefined),
  });
  useEffect(() => noteTurn(session.turn), [noteTurn, session.turn]);
  const { noteSent } = useLiveVoiceAgentFollowUp({ active: session.active, say: session.say, note: recordNote });
  useEffect(() => {
    sayRef.current = session.say;
    noteSentRef.current = noteSent;
  });

  // A new session starts with an empty strip; the last one's stays readable until then.
  const live: CommandBarLiveVoice = {
    ...session,
    working: assistant.working,
    start: () => {
      reset();
      setEndNote(undefined);
      // The brain's thread and process start alongside the voice, not on the first request.
      assistant.prepare();
      return session.start();
    },
  };
  return { live, strip, liveTools, endNote };
}
