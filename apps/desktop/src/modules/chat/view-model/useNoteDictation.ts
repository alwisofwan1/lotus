"use client";

import { useCallback, useEffect, useRef } from "react";

import { designCommand } from "@/lib/tauri/browser-preview";
import { nlComplete, setOtherAudioMuted } from "@/lib/tauri-api";
import { getVoiceAccuracySettings } from "@/modules/codecanvas/hooks/useVoiceAccuracySettings";
import { getVoiceInputSettings } from "@/modules/codecanvas/hooks/useVoiceInputSettings";
import { useSpeechToText } from "@/modules/voice-core/use-speech-to-text";
import { CODE_VOICE_NO_PROVIDER } from "@/modules/workspace-shell/hooks/useCodeVoice";
import { buildCodeVoiceDecoderContext, cleanUpCodeVoiceTranscript, finalizeCodeVoiceTranscript } from "@/modules/workspace-shell/services/code-voice-transcript";

/**
 * Dictation into a note's card: the page has the button and the text, Lotus has the microphone.
 * The same voice settings as the composers. Answers what the page asks: a note id, on or off.
 */
export function useNoteDictation(slot: string): (ask: { id: string | null; on: boolean }) => void {
  const note = useRef<string | null>(null);
  const say = useCallback(
    (state: "on" | "busy" | "off", text?: string, why?: string) => {
      if (note.current) void designCommand(slot, { do: "voice", id: note.current, state, text, why }).catch(() => {});
      if (state === "off") note.current = null;
    },
    [slot],
  );
  const stt = useSpeechToText({ onError: (why) => say("off", undefined, why) });
  const { interim, recording, available, start, stop, cancel } = stt;

  useEffect(() => {
    if (recording && interim) say("on", interim);
  }, [recording, interim, say]);
  // Music playing over the user would be heard by the mic.
  useEffect(() => {
    if (!recording) return;
    void setOtherAudioMuted(true);
    return () => void setOtherAudioMuted(false);
  }, [recording]);

  return useCallback(
    async ({ id, on }) => {
      if (on && id) {
        if (note.current) cancel();
        note.current = id;
        if (!available) return say("off", undefined, CODE_VOICE_NO_PROVIDER);
        say("on");
        if (!(await start(buildCodeVoiceDecoderContext(getVoiceAccuracySettings(), [])))) say("off");
        return;
      }
      if (!note.current) return;
      // Typing in the card or closing it: what was heard so far is already there.
      if (!id) {
        note.current = null;
        return cancel();
      }
      say("busy");
      const accuracy = getVoiceAccuracySettings();
      const input = getVoiceInputSettings();
      const raw = await stop();
      if (!raw.trim()) return say("off");
      const text = input.autoCleanup
        ? await cleanUpCodeVoiceTranscript(raw, { accuracy, paneNames: [], mode: input.dictationMode, signal: new AbortController().signal, callModel: (prompt, signal) => nlComplete(prompt, undefined, signal) }).then(
            (cleaned) => cleaned.text,
            () => finalizeCodeVoiceTranscript(raw, accuracy),
          )
        : finalizeCodeVoiceTranscript(raw, accuracy);
      say("off", text);
    },
    [available, cancel, say, start, stop],
  );
}
