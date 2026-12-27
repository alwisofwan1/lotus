"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowDownToLine, ArrowUp, Check, Plus, TriangleAlert, X } from "lucide-react";
import { pastedFiles, useChatAttachments } from "@/modules/chat/ui/useChatAttachments";
import type { BoardAgent } from "../../hooks/useBoardAgent";
import type { BoardBuild } from "../../hooks/useBoardBuild";
import { BOARD_AGENT_NAME, boardAgentPanelStore, useBoardAgentPanel } from "../../services/board-agent/board-agent-store";
import { RISK_WORDS } from "../../services/board-agent/board-git";
import { boardFileProblem, boardIdeas } from "../../services/board-agent/board-files";
import { partIdeas } from "../../services/board-agent/board-page";
import { isPageNode } from "../../services/board-agent/board-page-draw";
import { boardPartStore } from "../../services/board-agent/board-part-store";
import { nodeRect, shapesOfNodes } from "../../services/board-agent/board-shapes";
import { BoardBuilderPick } from "./BoardBuilderPick";
import { BoardFile } from "./BoardFile";
import { BoardModel } from "./BoardModel";
import { BoardPicture } from "./BoardPicture";

interface Props {
  agent: BoardAgent;
  build: BoardBuild;
  /** The new design on the stage: what one writes is about it. */
  target: { id: string; name: string } | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** A file is held over the Board. */
  onDropping: (dropping: boolean) => void;
  onFiles: (has: boolean) => void;
}

/**
 * What you want on top, the controls below: add files, choose the model, Send or Stop. Nothing changes places.
 *
 * occlusion-exempt: it shows only while a Board is in Focus, and a Board never holds a browser to cover.
 */
export function BoardAgentComposer({ agent, build, target, inputRef, onDropping, onFiles }: Props) {
  const { live, runner, selection, part } = agent;
  const { adding } = build;
  const [text, setText] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  // Where pasted files are saved; the Board may have no thread yet.
  const [pasteId] = useState(() => crypto.randomUUID());
  const files = useChatAttachments({ threadId: pasteId, anchor: boxRef, onDropAccepted: () => inputRef.current?.focus() });
  const drafts = files.drafts.map((d) => ({ ...d, problem: d.problem ?? boardFileProblem(runner, d.attachment) }));
  const blocked = drafts.some((d) => d.problem);
  const has = drafts.length > 0;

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

  const submit = async (words: string) => {
    const ask = words.trim();
    if (!ask || live || blocked) return;
    const sent = files.attachments;
    setText("");
    files.clear();
    inputRef.current?.focus();
    if (await agent.send(ask, sent, target && selection.length === 0 ? { about: [target.id] } : undefined)) return;
    // Nothing went out: give the words back, unless new ones were typed meanwhile.
    setText((now) => now || ask);
    files.restore(sent);
  };

  /** The page goes to the agent that builds it. Words are optional. */
  const add = async () => {
    const words = text;
    if (live) return;
    setText("");
    inputRef.current?.focus();
    if (!(await build.add(words))) setText((now) => now || words);
  };
  const go = () => (adding ? add() : submit(text));

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void go();
    } else if (event.key === "Escape") {
      // One Escape, one step: stop the agent, let go of the selection, then leave the field.
      event.preventDefault();
      if (live) agent.stop();
      else if (adding) build.cancel();
      else if (part) boardPartStore.set(null);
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
  const page = selection.length === 1 ? agent.shapes.find((n) => selected.has(n.id) && isPageNode(n)) : undefined;
  const pageBox = page ? nodeRect(page) : null;
  const drawn = live?.drawing?.shapes.length ?? 0;
  const total = live?.drawing?.count ?? 0;
  const progress = total ? Math.min(0.97, drawn / total) : 0.12;
  const placeholder = live ? `${BOARD_AGENT_NAME[live.who]} is working`
    : adding ? "Which page? Anything to add?"
    : part ? `Change the ${part.label.toLowerCase()}`
      : page ? "Ask for a change, or click a part of the page"
      : selection.length ? "Change the selection"
      : target ? `Ask for a change to the ${target.name} design`
      : has ? "What should it draw from this?"
        : agent.turns.length ? "Ask for a change, or something new" : "Describe it, or drop a file";
  const ideas = text.trim() || live || blocked || adding ? [] : part ? partIdeas(part.label).map((title) => ({ title, ask: title })) : boardIdeas(files.attachments);

  return (
    <div ref={boxRef} className="board-composer" data-dropping={files.dropping || undefined}>
      {selection.length || has ? (
        <div className="board-composer-refs">
          {adding && page ? (
            <div className="board-file board-file-selection">
              <BoardPicture shapes={shapesOfNodes([page], [], { x: 0, y: 0 })} />
              <span className="board-file-words"><b>Add to project</b><small>{`${String(page.data.areaLabel ?? "Page")}${pageBox ? `, ${Math.round(pageBox.w)} × ${Math.round(pageBox.h)}` : ""}`}</small></span>
              <button type="button" aria-label="Do not add it" onClick={() => { build.cancel(); inputRef.current?.focus(); }}><X size={12} /></button>
            </div>
          ) : part ? (
            <div className="board-file board-file-selection">
              <i className="board-part-swatch" style={{ background: part.color }} aria-hidden="true" />
              <span className="board-file-words"><b>{part.label}</b><small>{part.note}</small></span>
              <button type="button" aria-label="Back to the whole page" onClick={() => { boardPartStore.set(null); inputRef.current?.focus(); }}><X size={12} /></button>
            </div>
          ) : selection.length ? (
            <div className="board-file board-file-selection">
              <BoardPicture shapes={shapesOfNodes(agent.shapes.filter((n) => selected.has(n.id)), agent.edges, { x: 0, y: 0 })} />
              <span className="board-file-words"><b>{page ? String(page.data.areaLabel ?? "Page") : "Selection"}</b><small>{pageBox ? `${Math.round(pageBox.w)} × ${Math.round(pageBox.h)}` : selection.length === 1 ? "1 shape" : `${selection.length} shapes`}</small></span>
              <button type="button" aria-label="Remove the selection" onClick={() => agent.select([])}><X size={12} /></button>
            </div>
          ) : null}
          {adding ? null : drafts.map((d) => <BoardFile key={d.id} file={d.attachment} problem={d.problem} onRemove={() => { files.remove(d.id); inputRef.current?.focus(); }} />)}
        </div>
      ) : null}
      {ideas.length ? (
        <div className="board-ideas">
          {ideas.map((idea) => <button key={idea.title} type="button" title={idea.ask} onClick={() => void submit(idea.ask)}>{idea.title}</button>)}
        </div>
      ) : null}
      {adding ? (
        <ul className="board-gives">
          {["Every size, space and colour", "Your own components and tokens", build.builder.ownCopy ? `Written in the copy ${build.builder.name} works in` : "Written in your project folder, not committed", "Lotus compares the result with this frame"].map((line) => <li key={line}><Check size={13} aria-hidden="true" />{line}</li>)}
        </ul>
      ) : null}
      {adding && build.risk ? <p className="board-risk" role="alert"><TriangleAlert size={13} aria-hidden="true" />{RISK_WORDS[build.risk]}</p> : null}
      {build.problem ? <p className="board-composer-problem" role="alert">{build.problem}</p> : null}
      {files.error ? <p className="board-composer-problem" role="alert">{files.error}</p> : null}
      <textarea ref={inputRef} rows={1} value={text} placeholder={placeholder} aria-label="Ask the agent" onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} />
      <div className="board-composer-row">
        {adding ? <BoardBuilderPick here={build.here} builder={build.builder} onPick={build.pick} composerRef={boxRef} onDone={() => inputRef.current?.focus()} /> : <>
        <button type="button" className="board-round" aria-label="Add files" title="Add files — or paste, or drop them on the board" onClick={() => void files.pick().then(() => inputRef.current?.focus())}><Plus size={17} /></button>
        <BoardModel runner={runner} model={agent.model} onRunner={agent.setRunner} onModel={agent.setModel} composerRef={boxRef} onDone={() => inputRef.current?.focus()} />
        </>}
        {live ? (
          <button key="stop" type="button" className="board-round board-stop" aria-label="Stop" title="Stop" onClick={agent.stop}>
            <svg className="board-ring" data-waiting={!total || undefined} viewBox="0 0 36 36" aria-hidden="true">
              <circle cx="18" cy="18" r="15.9" />
              <circle cx="18" cy="18" r="15.9" style={{ strokeDashoffset: 100 - progress * 100 }} />
            </svg>
            <span aria-hidden="true" />
          </button>
        ) : adding ? (
          <button key="add" type="button" className="board-round board-send board-add" onClick={() => void add()}><ArrowDownToLine size={14} aria-hidden="true" />Add</button>
        ) : (
          <button key="send" type="button" className="board-round board-send" aria-label="Send" disabled={!text.trim() || blocked} onClick={() => void submit(text)}><ArrowUp size={17} /></button>
        )}
      </div>
    </div>
  );
}
