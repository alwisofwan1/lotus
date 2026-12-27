"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ViewportPortal, useReactFlow, useStore, useStoreApi, type Node, type Viewport } from "@xyflow/react";
import { chordLetter, hasPrimaryModifier } from "@/lib/hotkeys/platform-chords";
import type { BoardPictureOf } from "../../hooks/useBoardExport";
import { useVoiceBarRoom } from "../../hooks/useVoiceBarRoom";
import { useExportPicture } from "../../hooks/useExportPicture";
import { sceneOf, type Paper, type Piece } from "../../services/board-agent/board-export";
import { inkFor } from "../../services/board-agent/board-export-paint";
import { measuring } from "../../services/board-agent/board-export-text";
import type { Rect } from "../../services/board-agent/board-shapes";
import { isEditableCanvasKeyTarget } from "../../services/canvas-keyboard-guard";
import { canvasEaseOutQuint, canvasMotionDuration } from "../../services/canvas-motion";
import { BAR_GAP, BAR_HEIGHT, BoardExportBar, type ExportPick } from "./BoardExportBar";

const PAPERS: readonly Paper[] = ["dark", "light", "none", "pale"];
/** The user's last choice, for the next picture. */
const last: ExportPick = { paper: "dark", clear: "none", bare: true, kind: "png", scale: 2 };

/** Shows the whole picture with room for its bar, above what holds the foot of the canvas, and gives the user's own view back at the end. */
function useExportCamera(box: Rect | null, open: boolean, foot: number) {
  const flow = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const home = useRef<Viewport | null>(null);
  const { x = 0, y = 0, w = 0, h = 0 } = box ?? {};
  useLayoutEffect(() => {
    if (!w || !h) return;
    home.current ??= flow.getViewport();
    const free = { x: 66, y: 58, w: Math.max(120, width - 66 - (open ? 408 : 66)), h: Math.max(120, height - 58 - BAR_GAP - BAR_HEIGHT - Math.max(18, foot + 12)) };
    const zoom = Math.max(0.05, Math.min(1.4, free.w / w, free.h / h));
    void flow.setViewport({ zoom, x: free.x + (free.w - w * zoom) / 2 - x * zoom, y: free.y + (free.h - h * zoom) / 2 - y * zoom }, { duration: canvasMotionDuration(620), ease: canvasEaseOutQuint });
  }, [flow, x, y, w, h, width, height, open, foot]);
  useEffect(() => () => {
    if (home.current) void flow.setViewport(home.current, { duration: canvasMotionDuration(420), ease: canvasEaseOutQuint });
    home.current = null;
  }, [flow]);
}

/** A drawing in the ink of the chosen paper, in the place of its own node. */
function DrawnPiece({ piece, paper, z }: { piece: Piece; paper: Paper; z: number }) {
  const { box, turn, opacity, strokes, lines } = piece;
  const ink = inkFor(paper);
  return (
    <svg className="board-export-piece" style={{ zIndex: z }} aria-hidden="true">
      <g transform={`translate(${box.x} ${box.y})${turn ? ` rotate(${turn} ${box.w / 2} ${box.h / 2})` : ""}`} opacity={opacity}>
        {strokes.map((it, i) => <path key={i} d={it.d} fill={it.fill ? ink(it.fill) : "none"} stroke={it.stroke ? ink(it.stroke) : "none"} strokeWidth={it.width} strokeDasharray={it.dash} strokeLinecap="round" />)}
        {lines.map((it, i) => <text key={i} x={it.x} y={it.y} fontFamily={it.family} fontSize={it.px} fontWeight={it.weight} fill={ink(it.colour)} xmlSpace="preserve">{it.text}</text>)}
      </g>
    </svg>
  );
}

/**
 * The selection as the picture it will be: on its paper, in its ink, with the room around it. All else steps back.
 *
 * occlusion-exempt: over shapes on a Board, and a Board never holds a browser to cover.
 */
export function BoardExportView({ nodes, edges, name, file, from, boardId, cwd, open, onClose }: BoardPictureOf & { from: number; boardId: string; cwd: string | null; open: boolean; onClose: () => void }) {
  const store = useStoreApi();
  const zoom = useStore((s) => s.transform[2]);
  const [pick, setPick] = useState(last);
  const { paper, clear, bare, kind, scale } = pick;
  const paperRef = useRef<HTMLDivElement>(null);
  const zOf = (id: string) => store.getState().nodeLookup.get(id)?.internals.z ?? 0;

  // The words are measured in the page itself, out of sight and gone at once: the same shapes give the same scene.
  const scene = useMemo(() => {
    const { domNode, nodeLookup } = store.getState();
    const host = domNode?.parentElement;
    const z = (node: Node) => nodeLookup.get(node.id)?.internals.z ?? 0;
    return host ? measuring(host, (measure) => sceneOf([...nodes].sort((a, b) => z(a) - z(b)), edges, measure)) : null;
  }, [nodes, edges, store]);
  useExportCamera(scene?.box ?? null, open, useVoiceBarRoom());
  const picture = useExportPicture({ scene, boardId, cwd, file, bare: bare && paper === clear });

  const choose = (next: Partial<ExportPick>) => {
    Object.assign(last, next);
    if (last.paper === "none" || last.paper === "pale") last.clear = last.paper;
    setPick({ ...last });
    picture.forget();
  };

  // On the window, before the canvas: its keys would change what is in the picture.
  useEffect(() => {
    const hear = (event: globalThis.KeyboardEvent) => {
      const at = event.target instanceof Element ? event.target : null;
      if (isEditableCanvasKeyTarget(at) || (at && at !== document.body && !at.closest(".react-flow"))) return;
      // An open menu takes its own keys; Escape closes it first.
      if (at?.closest(".board-export-dock") && ["Tab", "Enter", " ", "ArrowUp", "ArrowDown"].includes(event.key)) return;
      if (event.key === "Escape") { if (document.querySelector(".board-export-menu")) return; onClose(); }
      else if (hasPrimaryModifier(event)) {
        const letter = chordLetter(event);
        if (letter === "c" && !event.shiftKey) void picture.run("copy", kind, paper, scale);
        else if (letter === "s" && !event.shiftKey) void picture.run("save", kind, paper, scale);
        else if (!(letter && "zxvdga".includes(letter)) && event.key !== "Backspace") return;
      } else if (event.key === "Tab") return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", hear, true);
    return () => window.removeEventListener("keydown", hear, true);
  });

  if (!scene) return null;
  const { box, pieces } = scene;
  // A page is seen as the picture it will be: its own frame can move, and is always white. Until then that frame is there.
  const alone = bare && paper === clear;
  const stills = pieces.flatMap((it) => { const url = it.page ? picture.stillOf(it, alone) : null; return url ? [{ it, url }] : []; });
  // With paper the picture comes in over the frame; one sees through a page that lost it.
  const live = pieces.filter((it) => it.asset || (it.page && !(alone && stills.some((still) => still.it === it))));
  const nodesOf = (ids: readonly string[]) => ids.map((id) => `.react-flow .react-flow__node[data-id="${CSS.escape(id)}"]`).join(",");
  const at = { transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h, "--u": 1 / zoom } as CSSProperties;
  const drawn = pieces.filter((it) => !live.includes(it));
  return (
    <>
      <style>{`${live.length ? `${nodesOf(live.map((it) => it.id))}{opacity:1!important}` : ""}${drawn.length ? `${nodesOf(drawn.map((it) => it.id))}{visibility:hidden!important}` : ""}`}</style>
      <ViewportPortal>
        <div ref={paperRef} className="board-export" style={at}>{PAPERS.map((it) => <i key={it} data-paper={it} data-on={it === paper || undefined} />)}</div>
        {stills.map(({ it, url }) => <svg key={`${it.id} ${alone}`} className="board-export-piece" data-still="" style={{ zIndex: zOf(it.id) }} aria-hidden="true"><image x={it.box.x} y={it.box.y} width={it.box.w} height={it.box.h} preserveAspectRatio="none" href={url} /></svg>)}
        {drawn.filter((it) => !it.page).map((it) => <DrawnPiece key={it.id} piece={it} paper={paper} z={zOf(it.id)} />)}
        <div className="board-export-over" style={at}>
          {picture.flash ? <div key={picture.flash} className="board-export-flash" /> : null}
        </div>
      </ViewportPortal>
      <div className="board-export-cover nodrag nopan nowheel" onClick={(event) => {
        const rect = paperRef.current!.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }} />
      <BoardExportBar name={name} scene={scene} picture={picture} pick={pick} from={from} onPick={choose} />
    </>
  );
}
