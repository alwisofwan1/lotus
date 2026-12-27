"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import { pageDocument, writePage } from "../../services/board-agent/board-page-dom";
import { canvasMotionEnabled } from "../../services/canvas-motion";

interface Props {
  html: string;
  title: string;
  /** A change glides in. Off while the page is still being written. */
  ease?: boolean;
  frameRef?: RefObject<HTMLIFrameElement | null>;
  /** The page is in the frame, or it changed. Called once more when a glide is over. */
  onRender?: (doc: Document) => void;
}

/**
 * A page the agent wrote, live. `allow-same-origin` without `allow-scripts`: Lotus can read and measure the page,
 * and the page can run nothing. It takes no pointer: the canvas moves it, and PageNode finds the part under the pointer.
 */
export function BoardPageFrame({ html, title, ease = false, frameRef, onRender }: Props) {
  const own = useRef<HTMLIFrameElement>(null);
  const ref = frameRef ?? own;
  const loaded = useRef(false);
  const late = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [first] = useState(() => pageDocument(html));

  const write = () => {
    const doc = ref.current?.contentDocument;
    if (!loaded.current || !doc?.body) return;
    const settles = writePage(doc, html, ease && canvasMotionEnabled());
    onRender?.(doc);
    clearTimeout(late.current);
    if (settles) late.current = setTimeout(() => onRender?.(doc), settles);
  };
  const latest = useRef(write);
  useEffect(() => { latest.current = write; });
  useEffect(() => latest.current(), [html]);
  useEffect(() => () => clearTimeout(late.current), []);

  return <iframe ref={ref} className="board-page-frame" title={title} sandbox="allow-same-origin" tabIndex={-1} srcDoc={first} onLoad={() => { loaded.current = true; latest.current(); }} />;
}
