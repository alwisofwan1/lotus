"use client";
import { useState } from "react";
import { writtenTo } from "../../services/board-agent/board-page-dom";
import { BoardPageFrame } from "./BoardPageFrame";

/**
 * The page for one more size on the stage. While the agent writes it, a line goes down with its last word and the
 * page of today stays under it; then the line of the comparison cuts it. One frame for both, so nothing blinks.
 */
export function BoardSizePage({ html, writing }: { html: string; writing: boolean }) {
  const [to, setTo] = useState(0);
  if (!writing && to !== 0) setTo(0);
  return (
    <>
      <div className="board-compare-design" data-new style={writing ? { clipPath: `inset(0 0 calc(100% - ${to}px) 0)` } : undefined}>
        <BoardPageFrame html={html} title="The new design" ease={!writing} onRender={(doc) => { if (writing) setTo((was) => Math.max(was, writtenTo(doc))); }} />
      </div>
      {writing ? <i className="board-compare-pen" style={{ transform: `translateY(${to}px)` }} /> : null}
    </>
  );
}
