"use client";
import { memo } from "react";
import { Copy } from "lucide-react";
import type { CanvasLiveVoiceController } from "../services/voice/use-canvas-live-voice-controller";

interface Props {
  trace: NonNullable<CanvasLiveVoiceController["voiceToolTrace"]>;
  copyState: CanvasLiveVoiceController["voiceDiagnosticsCopyState"];
  onCopy: CanvasLiveVoiceController["copyVoiceDiagnostics"];
}

/** The debug row for the last Live Voice tool call (shown only when voice tool tracing is on). */
export const VoiceToolTrace = memo(function VoiceToolTrace({ trace: voiceToolTrace, copyState: voiceDiagnosticsCopyState, onCopy: copyVoiceDiagnostics }: Props) {
  return (
    <div className="canvas-voice-tool-trace" data-ok={voiceToolTrace.ok ? "true" : "false"} role="status" aria-live="polite">
      <span className="canvas-voice-tool-trace__tool">{voiceToolTrace.tool}</span>
      {voiceToolTrace.contextVersion && <span>ctx v{voiceToolTrace.contextVersion}</span>}
      {voiceToolTrace.heardTarget && <span>heard {voiceToolTrace.heardTarget}</span>}
      {voiceToolTrace.resolvedTarget && <span>→ {voiceToolTrace.resolvedTarget}</span>}
      {voiceToolTrace.preview && <span className="canvas-voice-tool-trace__preview">“{voiceToolTrace.preview}”</span>}
      <span>{voiceToolTrace.ok ? voiceToolTrace.speak || "done" : voiceToolTrace.error || "failed"}</span>
      <button
        type="button"
        className="canvas-voice-tool-trace__copy"
        aria-label="Copy voice diagnostics"
        title="Copy sanitized voice diagnostics"
        onClick={() => void copyVoiceDiagnostics()}
      >
        <Copy size={11} aria-hidden />
        {voiceDiagnosticsCopyState === "copied" ? "Copied" : voiceDiagnosticsCopyState === "empty" ? "Empty" : voiceDiagnosticsCopyState === "failed" ? "Unavailable" : "Copy"}
      </button>
    </div>
  );
});
