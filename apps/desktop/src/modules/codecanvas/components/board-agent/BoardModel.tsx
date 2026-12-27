"use client";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown } from "lucide-react";
import { ChatModelMenu, modelChip, RunnerMark, useChatModels } from "@/modules/chat/ui/ChatModel";
import { BOARD_AGENT_NAME, BOARD_AGENTS, type BoardAgentRunner, type BoardModelPick } from "../../services/board-agent/board-agent-store";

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
  const sheetRef = useRef<HTMLDivElement>(null);
  const menu = { models, error, current: model?.model ?? null, effort: model?.effort ?? null, runner };
  const chip = modelChip(menu);
  // Until the agent has named its models: what was picked, or just the agent.
  const [name, effort] = models.length > 0 ? [chip.name, chip.effort] : [model?.label ?? BOARD_AGENT_NAME[runner], null];

  // After every render: the composer grows with its words and files.
  useLayoutEffect(() => {
    const box = open ? composerRef.current?.getBoundingClientRect() : null;
    const sheet = sheetRef.current;
    if (!box || !sheet) return;
    sheet.style.left = `${box.left}px`;
    sheet.style.width = `${box.width}px`;
    sheet.style.bottom = `${window.innerHeight - box.top + 8}px`;
    sheet.style.maxHeight = `${Math.max(200, box.top - 20)}px`;
  });

  useEffect(() => {
    if (!open) return;
    const sheet = sheetRef.current;
    if (!sheet?.contains(document.activeElement)) sheet?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    // The picked model can be far down the list.
    const picked = sheet?.querySelector<HTMLElement>('.chat-model-option[aria-pressed="true"]');
    const list = picked?.closest<HTMLElement>(".chat-model-list");
    if (picked && list) list.scrollTop = picked.offsetTop - list.offsetTop - list.clientHeight / 2 + picked.offsetHeight;
    const close = () => setOpen(false);
    const onDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as globalThis.Node)) close();
    };
    // On the way down: the canvas keeps some presses to itself.
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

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
