"use client";
import { Panel } from "@xyflow/react";
import { Check, Copy } from "lucide-react";
import type { useExportPicture } from "../../hooks/useExportPicture";
import type { Paper, Piece, PictureKind, Scene } from "../../services/board-agent/board-export";
import { showPicture } from "../../services/board-agent/board-export-files";
import { pieceSvg } from "../../services/board-agent/board-export-paint";

/** How high a small picture is, and how narrow or wide it may get. */
const SEAT = { h: 48, min: 36, max: 110 };

interface Props {
  scene: Scene;
  picture: ReturnType<typeof useExportPicture>;
  paper: Paper;
  /** Which lines Clear has. */
  clear: "none" | "pale";
  /** Pages on Clear go without their own paper. */
  bare: boolean;
  kind: PictureKind;
  scale: number;
  open: boolean;
  onPick: (next: { paper?: Paper; bare?: boolean; kind?: PictureKind; scale?: number }) => void;
}

/** What it will look like on each paper, and what to do with it. */
export function BoardExportShelf({ scene, picture, paper, clear, bare, kind, scale, open, onPick }: Props) {
  const { box, pieces } = scene;
  const { done, busy, failed, run } = picture;
  const width = Math.min(SEAT.max, Math.max(SEAT.min, (box.w * SEAT.h) / box.h));
  const papers: ReadonlyArray<[Paper, string]> = [["dark", "Dark"], ["light", "Light"], [clear, "Clear"]];
  // A page keeps its own colours, so with pages alone there are no lines to choose.
  const lines = paper === clear && pieces.some((it) => !it.page && !it.asset);
  const pages = paper === clear && pieces.some((it) => it.page);
  const heldOf = (it: Piece, on: Paper) => (on === clear && bare ? picture.stillOf(it, true) : null) ?? picture.stillOf(it, false);
  const small = (on: Paper) => pieces.map((it) => (it.page && !heldOf(it, on) ? `<rect x="${it.box.x}" y="${it.box.y}" width="${it.box.w}" height="${it.box.h}" rx="6" fill="#fff"/>` : pieceSvg(it, on, heldOf(it, on)))).join("");
  return (
    <Panel position="bottom-center" className="board-shelf board-export-shelf nodrag nopan" data-beside={open || undefined}>
      {/* First: the shelf styles its last part as the buttons. */}
      <p role="status" data-bad={failed ? "" : undefined}>
        {failed ?? (done?.what === "save" ? <>Saved in Downloads. <button type="button" onClick={() => void showPicture(done.path).catch(picture.fail)}>Show it</button></>
          : picture.cutting ? "Taking the paper away…"
          : kind === "svg" && pieces.some((it) => it.page) ? "Drawings stay sharp at any size. Pages go in as pictures." : null)}
      </p>
      <div role="radiogroup" aria-label="Background">
        {papers.map(([it, name]) => (
          <button key={name} type="button" role="radio" aria-checked={it === paper} className="board-export-mini" onClick={() => onPick({ paper: it })}>
            <span data-paper={it} style={{ width }}><svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: small(it) }} /></span>
            {name}
          </button>
        ))}
      </div>
      <div role="toolbar" aria-label="Export">
        <div className="board-export-kind" role="radiogroup" aria-label="File type">
          {(["png", "svg"] as const).map((it) => <button key={it} type="button" role="radio" aria-checked={it === kind} onClick={() => onPick({ kind: it })}>{it.toUpperCase()}</button>)}
        </div>
        {kind === "png" ? <button type="button" data-scale="" aria-label={`Size: ${scale} times`} title="Size of the picture" onClick={() => onPick({ scale: (scale % 3) + 1 })}>{scale}×</button> : null}
        {lines ? <button type="button" data-lines="" title={clear === "none" ? "For a white place. Press for light lines" : "For a dark place. Press for dark lines"} onClick={() => onPick({ paper: clear === "none" ? "pale" : "none" })}>{clear === "none" ? "Dark lines" : "Light lines"}</button> : null}
        {pages ? <button type="button" data-lines="" title={bare ? "The page alone. Press to keep its paper" : "The page on its paper. Press to take it away"} onClick={() => onPick({ bare: !bare })}>{bare ? "No paper" : "With paper"}</button> : null}
        <button type="button" disabled={busy !== null} onClick={() => void run("save", kind, paper, scale)}>{busy === "save" ? "Saving…" : "Save"}</button>
        <button type="button" data-main disabled={busy !== null} onClick={() => void run("copy", kind, paper, scale)}>
          {done?.what === "copy" ? <><Check size={15} aria-hidden="true" />Copied</> : busy === "copy" ? "Copying…" : <><Copy size={15} aria-hidden="true" />Copy</>}
        </button>
      </div>
    </Panel>
  );
}
