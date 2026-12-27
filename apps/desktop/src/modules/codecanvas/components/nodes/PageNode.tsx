"use client";
import { memo, useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { Handle, NodeResizer, Position, useReactFlow, useStore, type NodeProps } from "@xyflow/react";
import type { CanvasShapeNodeData } from "../../types/canvas";
import { useBoardAgentPanel } from "../../services/board-agent/board-agent-store";
import type { PagePart } from "../../services/board-agent/board-page";
import { describePart, elementAt, partUnder } from "../../services/board-agent/board-page-dom";
import { usePageFonts } from "../../services/board-agent/board-page-fonts";
import { boardPartStore, useBoardPart } from "../../services/board-agent/board-part-store";
import { BoardPageFrame } from "../board-agent/BoardPageFrame";
import { ShapeNode } from "./ShapeNode";

const WIRES = [["wire-top", Position.Top], ["wire-right", Position.Right], ["wire-bottom", Position.Bottom], ["wire-left", Position.Left]] as const;
type Box = Pick<PagePart, "x" | "y" | "w" | "h">;

/** Words over a page keep their size at every zoom. */
function useUnzoom() {
  const zoom = useStore((s) => s.transform[2]);
  return `scale(${1 / zoom})`;
}

function Name({ name, w, h, missing }: { name: string; w: number; h: number; missing: string[] }) {
  return <div className="board-page-name" style={{ transform: useUnzoom() }}><b>{name}</b>{`${Math.round(w)} × ${Math.round(h)}`}{missing.length ? <span title={`${missing.join(", ")} is not in the project, so the page shows another font. Its words can break in other places.`}>{`${missing[0]} is missing`}</span> : null}</div>;
}

function Mark({ box, size }: { box: Box; size: boolean }) {
  const unzoom = useUnzoom();
  return (
    <div className="board-page-mark" data-picked={size || undefined} style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}>
      {size ? <span style={{ transform: `translateX(-50%) ${unzoom}` }}>{`${box.w} × ${box.h}`}</span> : null}
    </div>
  );
}

/** A page on the Board. With the agent's panel open, a click picks the part of the page under the pointer. */
const PageNode = memo(function PageNode({ id, data, selected, width = 0, height = 0 }: NodeProps) {
  const { text: html = "", areaLabel = "Page" } = data as CanvasShapeNodeData;
  const { missing } = usePageFonts(html);
  const flow = useReactFlow();
  const frame = useRef<HTMLIFrameElement>(null);
  const picking = useBoardAgentPanel().open;
  const picked = useBoardPart();
  const part = picked?.nodeId === id ? picked : null;
  const [hover, setHover] = useState<Box | null>(null);
  const pressed = useRef({ x: 0, y: 0 });
  const grown = useRef<string | null>(null);

  const partAt = (event: MouseEvent) => {
    const el = frame.current;
    const doc = el?.contentDocument;
    if (!el || !doc?.body) return null;
    const rect = el.getBoundingClientRect();
    const scale = rect.width / el.offsetWidth || 1;
    const found = partUnder(doc, (event.clientX - rect.left) / scale, (event.clientY - rect.top) / scale);
    return found ? { doc, found } : null;
  };

  const onMove = (event: PointerEvent) => {
    const at = picking && event.buttons === 0 ? partAt(event) : null;
    const box = at?.found.getBoundingClientRect();
    setHover((was) => (!box ? null : was && was.x === box.x && was.y === box.y && was.w === box.width && was.h === box.height ? was : { x: box.x, y: box.y, w: box.width, h: box.height }));
  };

  const onClick = (event: MouseEvent) => {
    const moved = Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y) > 4;
    if (!picking || moved || event.shiftKey || event.metaKey || event.ctrlKey) return;
    const at = partAt(event);
    boardPartStore.set(at ? describePart(id, at.doc, at.found) : null);
  };

  const onRender = useCallback((doc: Document) => {
    // A page longer than its frame gets a longer frame. Once per version: a page that always wants more would grow forever.
    const tall = doc.documentElement.scrollHeight;
    if (tall > height + 1 && grown.current !== html) {
      grown.current = html;
      flow.setNodes((all) => all.map((n) => (n.id === id ? { ...n, height: tall, style: { ...n.style, height: tall } } : n)));
    }
    const now = boardPartStore.get();
    if (now?.nodeId !== id) return;
    const el = elementAt(doc, now.path);
    boardPartStore.set(el ? describePart(id, doc, el) : null);
  }, [flow, height, html, id]);

  // A new width lays the page out again.
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (doc?.body?.childElementCount) onRender(doc);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new size, onRender itself runs after each change of the page
  }, [width, height]);

  useEffect(() => { if (!selected) boardPartStore.leave(id); }, [selected, id]);
  useEffect(() => () => boardPartStore.leave(id), [id]);

  return (
    <div className="board-page" data-selected={(selected && !part) || undefined} onPointerDown={(event) => { pressed.current = { x: event.clientX, y: event.clientY }; }} onPointerMove={onMove} onPointerLeave={() => setHover(null)} onClick={onClick}>
      <NodeResizer minWidth={200} minHeight={80} isVisible={selected && !part} handleClassName="canvas-node-resize-handle" lineClassName="canvas-node-resize-line" />
      {WIRES.map(([wire, position]) => <Handle key={wire} id={wire} type="source" position={position} className="canvas-shape-wire-handle" isConnectableStart={false} />)}
      <Name name={areaLabel} w={width} h={height} missing={missing} />
      <BoardPageFrame html={html} title={areaLabel} ease frameRef={frame} onRender={onRender} />
      {hover ? <Mark box={hover} size={false} /> : null}
      {part ? <Mark box={part} size /> : null}
    </div>
  );
});

/** A drawn shape, or a page: both are shapes to the canvas, so a page is saved, copied and undone like one. */
export const ShapeOrPageNode = memo(function ShapeOrPageNode(props: NodeProps) {
  return (props.data as CanvasShapeNodeData).shape === "page" ? <PageNode {...props} /> : <ShapeNode {...props} />;
});
