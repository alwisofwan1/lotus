"use client";
import { useRef, useState, type RefObject } from "react";
import { Check, ChevronDown } from "lucide-react";
import { RunnerMark } from "@/modules/chat/ui/ChatModel";
import { newBuilders, type BoardBuilder, type BuilderId } from "../../services/board-agent/board-build";
import { useBoardSheet } from "./useBoardSheet";

interface Props {
  /** The agents on this canvas. */
  here: readonly BoardBuilder[];
  builder: BoardBuilder;
  onPick: (id: BuilderId) => void;
  composerRef: RefObject<HTMLDivElement | null>;
  onDone: () => void;
}

/**
 * Who builds the page in the project: an agent on this canvas, or a new one.
 *
 * occlusion-exempt: it shows only while a Board is in Focus, and a Board never holds a browser to cover.
 */
export function BoardBuilderPick({ here, builder, onPick, composerRef, onDone }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const sheetRef = useBoardSheet({ open, close: () => setOpen(false), around: ref, composerRef });
  const row = (one: BoardBuilder) => (
    <button key={one.id} type="button" aria-pressed={one.id === builder.id} onClick={() => { onPick(one.id); setOpen(false); onDone(); }}>
      {one.mark ? <RunnerMark runner={one.mark} /> : <i aria-hidden="true" />}
      <b>{one.name}</b>
      <small>{one.note}</small>
      {one.id === builder.id ? <Check size={14} aria-hidden="true" /> : null}
    </button>
  );
  return (
    <div ref={ref} className="board-who" onKeyDown={(event) => {
      if (event.key !== "Escape" || !open) return;
      event.stopPropagation();
      setOpen(false);
      onDone();
    }}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} title={`Who adds it: ${builder.name}, ${builder.note}`} onClick={() => setOpen(!open)}>
        {builder.mark ? <RunnerMark runner={builder.mark} /> : null}
        <b>{builder.name}</b>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open ? (
        <div ref={sheetRef} className="board-model board-people" role="dialog" aria-label="Who adds it">
          {here.length ? <h4>On this canvas</h4> : null}
          {here.map(row)}
          <h4>Opens beside the board</h4>
          {newBuilders.map(row)}
        </div>
      ) : null}
    </div>
  );
}
