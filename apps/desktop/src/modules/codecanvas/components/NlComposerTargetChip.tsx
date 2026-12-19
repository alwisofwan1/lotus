"use client";
import { memo } from "react";
import { X } from "lucide-react";
import { ComposerTargetLabel } from "@/modules/workspace-shell/components/composer-voice-parts";
import type { ComposerTarget } from "../hooks/useComposerTarget";

interface Props {
  target: ComposerTarget;
  /** While the mic is open the chip carries the cancel button. */
  listening: boolean;
  onCancel: () => void;
}

/** The Composer Target chip: where Enter sends what is in the field now. */
export const NlComposerTargetChip = memo(function NlComposerTargetChip({ target: composerTarget, listening, onCancel: cancelRecording }: Props) {
  return (
    <span className="canvas-nl-target">
      {listening ? (
        <button
          type="button"
          className="ws-round-button"
          data-variant="cancel"
          aria-label="Cancel dictation"
          title="Cancel (Esc)"
          onClick={cancelRecording}
        >
          <X size={15} strokeWidth={2} />
        </button>
      ) : null}
      {/* "auto" (no agent named, Lotus decides) is a tooltip now, not a word in the chip. */}
      <span className="canvas-nl-target-dot" data-decides={composerTarget.decides ? "true" : undefined} title={composerTarget.decides ? "No agent named — Lotus will decide" : undefined}>
        <ComposerTargetLabel target={{ label: composerTarget.label, locked: composerTarget.locked }} />
        {composerTarget.decides ? <span className="sr-only">, Lotus will decide</span> : null}
      </span>
    </span>
  );
});
