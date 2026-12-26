"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowUp, ChevronDown, Plus, X } from "lucide-react";
import { pastedFiles, useChatAttachments } from "@/modules/chat/ui/useChatAttachments";
import type { BoardAgent } from "../../hooks/useBoardAgent";
import { BOARD_AGENT_NAME, BOARD_AGENTS, boardAgentPanelStore, useBoardAgentPanel } from "../../services/board-agent/board-agent-store";
import { boardFileProblem, boardIdeas } from "../../services/board-agent/board-files";
import { shapesOfNodes } from "../../services/board-agent/board-shapes";
import { BoardFile } from "./BoardFile";
import { BoardPicture } from "./BoardPicture";

interface Props {
  agent: BoardAgent;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** A file is held over the Board. */
  onDropping: (dropping: boolean) => void;
  onFiles: (has: boolean) => void;
}

/**
 * What you want on top, the controls below: add files, choose the agent, Send or Stop. Nothing changes places.
 *
 * occlusion-exempt: it shows only while a Board is in Focus, and a Board never holds a browser to cover.
 */
export function BoardAgentComposer({ agent, inputRef, onDropping, onFiles }: Props) {
  const { live, runner, selection } = agent;
  const [text, setText] = useState("");
  const [choosing, setChoosing] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Where pasted files are saved; the Board may have no thread yet.
  const [pasteId] = useState(() => crypto.randomUUID());
  const files = useChatAttachments({ threadId: pasteId, anchor: boxRef, onDropAccepted: () => inputRef.current?.focus() });
  const drafts = files.drafts.map((d) => ({ ...d, problem: d.problem ?? boardFileProblem(runner, d.attachment) }));
  const blocked = drafts.some((d) => d.problem);
  const has = drafts.length > 0;
  const name = BOARD_AGENT_NAME[runner];

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }, [text, inputRef]);

  useEffect(() => onDropping(files.dropping), [files.dropping, onDropping]);
  useEffect(() => onFiles(has), [has, onFiles]);

  // Documents dropped while the panel was closed.
  const { dropped } = useBoardAgentPanel();
  const { attachPaths } = files;
  const attachRef = useRef(attachPaths);
  useEffect(() => { attachRef.current = attachPaths; });
  useEffect(() => {
    // Taken once: React runs this twice in development.
    const paths = boardAgentPanelStore.takeDropped();
    if (paths.length > 0) void attachRef.current([...paths]);
  }, [dropped]);

  useEffect(() => {
    if (!choosing) return;
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.parentElement?.contains(event.target as globalThis.Node)) setChoosing(false);
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [choosing]);

  const submit = async (words: string) => {
    const ask = words.trim();
    if (!ask || live || blocked) return;
    const sent = files.attachments;
    setText("");
    files.clear();
    inputRef.current?.focus();
    if (await agent.send(ask, sent)) return;
    // Nothing went out: give the words back, unless new ones were typed meanwhile.
    setText((now) => now || ask);
    files.restore(sent);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit(text);
    } else if (event.key === "Escape") {
      // One Escape, one step: stop the agent, let go of the selection, then leave the field.
      event.preventDefault();
      if (live) agent.stop();
      else if (selection.length) agent.select([]);
      else event.currentTarget.blur();
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    const pasted = pastedFiles(event.clipboardData);
    if (pasted.length === 0) return;
    event.preventDefault();
    void files.paste(pasted);
  };

  const selected = new Set(selection);
  const drawn = live?.drawing?.shapes.length ?? 0;
  const total = live?.drawing?.count ?? 0;
  const progress = total ? Math.min(0.97, drawn / total) : 0.12;
  const placeholder = live ? `${BOARD_AGENT_NAME[live.who]} is working`
    : selection.length ? "Change the selection"
      : has ? "What should it draw from this?"
        : agent.turns.length ? "Ask for a change, or something new" : "Describe it, or drop a file";
  const ideas = text.trim() || live || blocked ? [] : boardIdeas(files.attachments);

  return (
    <div ref={boxRef} className="board-composer" data-dropping={files.dropping || undefined}>
      {selection.length || has ? (
        <div className="board-composer-refs">
          {selection.length ? (
            <div className="board-file board-file-selection">
              <BoardPicture shapes={shapesOfNodes(agent.shapes.filter((n) => selected.has(n.id)), agent.edges, { x: 0, y: 0 })} />
              <span className="board-file-words"><b>Selection</b><small>{selection.length === 1 ? "1 shape" : `${selection.length} shapes`}</small></span>
              <button type="button" aria-label="Remove the selection" onClick={() => agent.select([])}><X size={12} /></button>
            </div>
          ) : null}
          {drafts.map((d) => <BoardFile key={d.id} file={d.attachment} problem={d.problem} onRemove={() => { files.remove(d.id); inputRef.current?.focus(); }} />)}
        </div>
      ) : null}
      {ideas.length ? (
        <div className="board-ideas">
          {ideas.map((idea) => <button key={idea.title} type="button" title={idea.ask} onClick={() => void submit(idea.ask)}>{idea.title}</button>)}
        </div>
      ) : null}
      {files.error ? <p className="board-composer-problem" role="alert">{files.error}</p> : null}
      <textarea ref={inputRef} rows={1} value={text} placeholder={placeholder} aria-label="Ask the agent" onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} />
      <div className="board-composer-row">
        <button type="button" className="board-round" aria-label="Add files" title="Add files — or paste, or drop them on the board" onClick={() => void files.pick().then(() => inputRef.current?.focus())}><Plus size={17} /></button>
        <div className="board-who">
          <button type="button" aria-haspopup="menu" aria-expanded={choosing} title="Choose the agent" onClick={() => setChoosing((v) => !v)}>{name}<ChevronDown size={12} aria-hidden="true" /></button>
          {choosing ? (
            <div ref={menuRef} className="board-who-menu" role="menu" aria-label="Agent" onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.stopPropagation();
                setChoosing(false);
                inputRef.current?.focus();
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
                items[(items.indexOf(document.activeElement as HTMLElement) + 1) % items.length]?.focus();
              }
            }}>
              {BOARD_AGENTS.map((id) => (
                <button key={id} type="button" role="menuitemradio" aria-checked={id === runner} onClick={() => {
                  agent.setRunner(id);
                  setChoosing(false);
                  inputRef.current?.focus();
                }}>{BOARD_AGENT_NAME[id]}</button>
              ))}
            </div>
          ) : null}
        </div>
        {live ? (
          <button key="stop" type="button" className="board-round board-stop" aria-label="Stop" title="Stop" onClick={agent.stop}>
            <svg className="board-ring" data-waiting={!total || undefined} viewBox="0 0 36 36" aria-hidden="true">
              <circle cx="18" cy="18" r="15.9" />
              <circle cx="18" cy="18" r="15.9" style={{ strokeDashoffset: 100 - progress * 100 }} />
            </svg>
            <span aria-hidden="true" />
          </button>
        ) : (
          <button key="send" type="button" className="board-round board-send" aria-label="Send" disabled={!text.trim() || blocked} onClick={() => void submit(text)}><ArrowUp size={17} /></button>
        )}
      </div>
    </div>
  );
}
