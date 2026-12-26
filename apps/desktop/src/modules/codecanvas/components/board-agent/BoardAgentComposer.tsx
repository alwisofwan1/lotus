"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowUp, Plus, X } from "lucide-react";
import { attachmentProblem, IMAGE_MIME_TYPES } from "@/modules/chat/domain/attachments";
import type { Attachment } from "@/modules/chat/domain/thread-event";
import type { BoardAgent } from "../../hooks/useBoardAgent";
import { attachToBoardThread, boardThread } from "../../services/board-agent/board-agent-chat";
import { BOARD_AGENT_NAME, BOARD_AGENTS } from "../../services/board-agent/board-agent-store";
import { shapesOfNodes } from "../../services/board-agent/board-shapes";
import { BoardPicture } from "./BoardPicture";

interface Picture {
  attachment: Attachment;
  url: string;
}

interface Props {
  agent: BoardAgent;
  boardId: string;
  cwd: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}

const readUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error ?? new Error("The image could not be read."));
  reader.readAsDataURL(file);
});

/**
 * One row: add an image, say what you want, and one control that is the agent's name, Send or Stop.
 *
 * occlusion-exempt: it shows only while a Board is in Focus, and a Board never holds a browser to cover.
 */
export function BoardAgentComposer({ agent, boardId, cwd, inputRef }: Props) {
  const { live, runner, selection } = agent;
  const [text, setText] = useState("");
  const [picture, setPicture] = useState<Picture | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const name = BOARD_AGENT_NAME[runner];

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }, [text, inputRef]);

  useEffect(() => {
    if (!choosing) return;
    menuRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const close = (event: PointerEvent) => {
      if (!menuRef.current?.parentElement?.contains(event.target as globalThis.Node)) setChoosing(false);
    };
    window.addEventListener("pointerdown", close, true);
    return () => window.removeEventListener("pointerdown", close, true);
  }, [choosing]);

  const submit = async () => {
    const ask = text.trim();
    if (!ask || live) return;
    const sentPicture = picture;
    setText("");
    setPicture(null);
    setProblem(null);
    if (await agent.send(ask, sentPicture ? [sentPicture.attachment] : [])) return;
    // Nothing went out: give the words back, unless new ones were typed meanwhile.
    setText((now) => now || ask);
    setPicture((now) => now ?? sentPicture);
  };

  const attach = async (file: File) => {
    setProblem(null);
    if (!(IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) return setProblem("Use a PNG, JPEG, GIF or WebP image.");
    try {
      const url = await readUrl(file);
      const attachment = await attachToBoardThread(await boardThread(boardId, runner, cwd), file);
      const wrong = attachmentProblem(attachment);
      if (wrong) setProblem(wrong);
      else setPicture({ attachment, url });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
    inputRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      // One Escape, one step: stop the agent, let go of the selection, then leave the field.
      event.preventDefault();
      if (live) agent.stop();
      else if (selection.length) agent.select([]);
      else event.currentTarget.blur();
    }
  };

  const onPaste = (event: ClipboardEvent) => {
    const file = [...event.clipboardData.files].find((f) => f.type.startsWith("image/"));
    if (!file) return;
    event.preventDefault();
    void attach(file);
  };

  const selected = new Set(selection);
  const drawn = live?.drawing?.shapes.length ?? 0;
  const total = live?.drawing?.count ?? 0;
  const progress = total ? Math.min(0.97, drawn / total) : 0.12;
  const working = live ? (live.drawing ? "is drawing" : "is thinking") : "";
  const placeholder = live ? `${BOARD_AGENT_NAME[live.who]} ${working}` : selection.length ? "Change the selection" : "Draw anything";

  return (
    <div className="board-composer">
      {selection.length || picture ? (
        <div className="board-composer-refs">
          {selection.length ? (
            <div className="board-composer-ref">
              <BoardPicture shapes={shapesOfNodes(agent.shapes.filter((n) => selected.has(n.id)), agent.edges, { x: 0, y: 0 })} />
              <button type="button" aria-label="Remove the selection" onClick={() => agent.select([])}><X size={11} /></button>
            </div>
          ) : null}
          {picture ? (
            <div className="board-composer-ref">
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL; next/image cannot optimize it */}
              <img src={picture.url} alt={picture.attachment.name} />
              <button type="button" aria-label="Remove the image" onClick={() => setPicture(null)}><X size={11} /></button>
            </div>
          ) : null}
        </div>
      ) : null}
      {problem ? <p className="board-composer-problem" role="alert">{problem}</p> : null}
      <div className="board-composer-row">
        <button type="button" className="board-round" aria-label="Add an image" title="Add an image" onClick={() => fileRef.current?.click()}><Plus size={17} /></button>
        <input ref={fileRef} type="file" accept={IMAGE_MIME_TYPES.join(",")} hidden onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void attach(file);
        }} />
        <textarea ref={inputRef} rows={1} value={text} placeholder={placeholder} aria-label="Ask the agent" onChange={(event) => setText(event.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} />
        {live ? (
          <button key="stop" type="button" className="board-round board-stop" aria-label="Stop" title="Stop" onClick={agent.stop}>
            <svg className="board-ring" data-waiting={!total || undefined} viewBox="0 0 36 36" aria-hidden="true">
              <circle cx="18" cy="18" r="15.9" />
              <circle cx="18" cy="18" r="15.9" style={{ strokeDashoffset: 100 - progress * 100 }} />
            </svg>
            <span aria-hidden="true" />
          </button>
        ) : text.trim() ? (
          <button key="send" type="button" className="board-round board-send" aria-label="Send" onClick={() => void submit()}><ArrowUp size={17} /></button>
        ) : (
          <div key="who" className="board-who">
            <button type="button" aria-haspopup="menu" aria-expanded={choosing} title="Choose the agent" onClick={() => setChoosing((v) => !v)}>{name}</button>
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
        )}
      </div>
    </div>
  );
}
