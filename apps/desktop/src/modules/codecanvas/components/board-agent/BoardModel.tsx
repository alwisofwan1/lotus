"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown } from "lucide-react";
import { ChatModelMenu, modelChip, RunnerMark, useChatModels } from "@/modules/chat/ui/ChatModel";
import { BOARD_AGENT_NAME, BOARD_AGENTS, type BoardAgentRunner, type BoardModelPick } from "../../services/board-agent/board-agent-store";
import { useBoardSheet } from "./useBoardSheet";

interface Props {
  runner: BoardAgentRunner;
  /** Null: the agent's own default. */
  model: BoardModelPick | null;
  onRunner: (runner: BoardAgentRunner) => void;
  onModel: (pick: BoardModelPick) => void;
  /** The sheet stands on it, as wide as it is, so it never covers what is being typed. */
  composerRef: RefObject<HTMLDivElement | null>;
  /** The keyboard goes back to the words. */
  onDone: () => void;
}

/**
 * Who draws, on which model, and how long it thinks: Chat's model menu (ChatModel.tsx) in the Board's clothes.
 *
 * occlusion-exempt: it shows only while a Board is in Focus, and a Board never holds a browser to cover.
 */
export function BoardModel({ runner, model, onRunner, onModel, composerRef, onDone }: Props) {
  const [open, setOpen] = useState(false);
  const { models, error } = useChatModels(runner);
  const ref = useRef<HTMLDivElement>(null);
  const sheetRef = useBoardSheet({ open, close: () => setOpen(false), around: ref, composerRef });
  const menu = { models, error, current: model?.model ?? null, effort: model?.effort ?? null, runner };
  const chip = modelChip(menu);
  // Until the agent has named its models: what was picked, or just the agent.
  const [name, effort] = models.length > 0 ? [chip.name, chip.effort] : [model?.label ?? BOARD_AGENT_NAME[runner], null];

  // The picked model can be far down the list.
  useEffect(() => {
    const picked = open ? sheetRef.current?.querySelector<HTMLElement>('.chat-model-option[aria-pressed="true"]') : null;
    const list = picked?.closest<HTMLElement>(".chat-model-list");
    if (picked && list) list.scrollTop = picked.offsetTop - list.offsetTop - list.clientHeight / 2 + picked.offsetHeight;
  }, [open, sheetRef]);

  return (
    <div ref={ref} className="board-who" onKeyDown={(event) => {
      if (event.key !== "Escape" || !open) return;
      event.stopPropagation();
      setOpen(false);
      onDone();
    }}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} title={`Model: ${[BOARD_AGENT_NAME[runner], name, effort].filter(Boolean).join(" · ")}`} onClick={() => setOpen(!open)}>
        <RunnerMark runner={runner} />
        <b>{name}</b>{" "}
        {effort ? <span>{effort}</span> : null}
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open ? (
        <div ref={sheetRef} className="board-model" role="dialog" aria-label="Model">
          <ChatModelMenu
            {...menu}
            runners={BOARD_AGENTS}
            onRunner={(next) => onRunner(next as BoardAgentRunner)}
            onPick={async (picked, label, nextEffort) => onModel({ model: picked, label, effort: nextEffort ?? null })}
            busy={false}
            onBusy={() => {}}
            onClose={() => setOpen(false)}
            stay
          />
        </div>
      ) : null}
    </div>
  );
}
