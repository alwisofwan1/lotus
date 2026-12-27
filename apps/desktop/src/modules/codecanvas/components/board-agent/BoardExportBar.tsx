"use client";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useStore } from "@xyflow/react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { isMacPlatform } from "@/lib/platform";
import type { useExportPicture } from "../../hooks/useExportPicture";
import { pngSize, type Paper, type PictureKind, type Scene } from "../../services/board-agent/board-export";
import { showPicture } from "../../services/board-agent/board-export-files";
import { canvasMotionDuration } from "../../services/canvas-motion";

/** Between the picture and its bar, in screen pixels. */
export const BAR_GAP = 14;
export const BAR_HEIGHT = 44;

export interface ExportPick {
  paper: Paper;
  clear: "none" | "pale";
  bare: boolean;
  kind: PictureKind;
  scale: number;
}

interface Props {
  name: string;
  scene: Scene;
  picture: ReturnType<typeof useExportPicture>;
  pick: ExportPick;
  /** The width of the bar that was under the selection: this one grows out of it. */
  from: number;
  onPick: (next: Partial<ExportPick>) => void;
}

const SCALES = [1, 2, 3];

/** What is chosen once and then left alone: the kind of file, its size, and how a clear picture is made. */
function FormatMenu({ scene, pick, onPick, onClose }: Pick<Props, "scene" | "pick" | "onPick"> & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { box, pieces } = scene;
  const { paper, clear, bare, kind, scale } = pick;
  const onClear = paper === clear;
  const pages = pieces.some((it) => it.page);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]')?.focus({ preventScroll: true }); }, []);
  const move = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const items = [...ref.current!.querySelectorAll<HTMLElement>("button")];
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  };
  const file = (next: Partial<ExportPick>, on: boolean, label: string, note: string) => (
    <button key={label} type="button" role="menuitemradio" aria-checked={on} onClick={() => { onPick(next); onClose(); }}>
      {on ? <Check size={15} aria-hidden="true" /> : <i />}{label}<em>{note}</em>
    </button>
  );
  const choice = (on: boolean, next: Partial<ExportPick>, label: string) => (
    <button type="button" role="menuitemcheckbox" aria-checked={on} onClick={() => onPick(next)}>{label}<b /></button>
  );
  return (
    <div ref={ref} className="board-export-menu" role="menu" aria-label="File" onKeyDown={move}>
      {SCALES.map((it) => file({ kind: "png", scale: it }, kind === "png" && scale === it, `PNG ${it}×`, pngSize(box, it).join(" × ")))}
      {file({ kind: "svg" }, kind === "svg", "SVG", pages ? "Pages stay pictures" : "Sharp at any size")}
      {onClear ? <>
        <hr />
        {pages ? choice(!bare, { bare: !bare }, pieces.length > 1 ? "Keep the pages' paper" : "Keep the page's paper") : null}
        {/* A page keeps its own colours, so with pages alone there are no lines to choose. */}
        {pieces.some((it) => !it.page && !it.asset) ? choice(clear === "pale", { paper: clear === "pale" ? "none" : "pale" }, "Light lines, for a dark place") : null}
      </> : null}
    </div>
  );
}

/**
 * Under the picture, and with it wherever it goes: its paper, its kind of file, and what to do with it.
 *
 * occlusion-exempt: over shapes on a Board, and a Board never holds a browser to cover.
 */
export function BoardExportBar({ name, scene, picture, pick, from, onPick }: Props) {
  const { box } = scene;
  const x = useStore((s) => s.transform[0] + (box.x + box.w / 2) * s.transform[2]);
  const y = useStore((s) => s.transform[1] + (box.y + box.h) * s.transform[2]);
  const [menu, setMenu] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const format = useRef<HTMLButtonElement>(null);
  const { paper, clear, kind, scale } = pick;
  const { done, busy, failed, run } = picture;
  const papers: ReadonlyArray<[Paper, string]> = [["dark", "Dark"], ["light", "Light"], [clear, "Clear"]];

  useLayoutEffect(() => {
    const el = bar.current;
    const duration = canvasMotionDuration(450);
    if (!el?.animate || !from || !duration) return;
    const grow = el.animate([{ width: `${from}px` }, { width: `${el.offsetWidth}px` }], { duration, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
    return () => grow.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it opens
  }, []);

  const closeMenu = () => {
    setMenu(false);
    format.current?.focus({ preventScroll: true });
  };
  // Any press outside of it closes the menu.
  useEffect(() => {
    if (!menu) return;
    const press = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".board-export-dock")) return;
      setMenu(false);
    };
    // On the window: a click in WebKit leaves no button with the focus.
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setMenu(false);
      format.current?.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [menu]);

  const saved = done?.what === "save" ? done.path : null;
  const note = failed ?? (picture.cutting ? "Taking the paper away…" : null);
  return (
    <div className="board-export-dock nodrag nopan nowheel" style={{ transform: `translate(${x}px, ${y + BAR_GAP}px) translateX(-50%)` }}>
      {menu ? <FormatMenu scene={scene} pick={pick} onPick={onPick} onClose={closeMenu} /> : null}
      <p role="status" data-bad={failed ? "" : undefined} hidden={!note || menu}>{note}</p>
      <div ref={bar} className="board-bar board-export-bar" role="toolbar" aria-label={`Export ${name}`}>
        <div role="radiogroup" aria-label="Background">
          {papers.map(([it, label]) => (
            <button key={label} type="button" role="radio" aria-checked={it === paper} aria-label={label} title={label} onClick={() => onPick({ paper: it })}><i data-paper={it} /><span>{label}</span></button>
          ))}
        </div>
        <hr />
        <button ref={format} type="button" aria-haspopup="menu" aria-expanded={menu} title="Kind of file and size" onClick={() => setMenu((was) => !was)}>{kind === "png" ? `PNG ${scale}×` : "SVG"}<ChevronDown size={12} aria-hidden="true" /></button>
        {saved
          ? <button type="button" onClick={() => void showPicture(saved).catch(picture.fail)}>{isMacPlatform() ? "Show in Finder" : "Show in folder"}</button>
          : <button type="button" data-save="" disabled={busy !== null} onClick={() => void run("save", kind, paper, scale)}>{busy === "save" ? "Saving…" : "Save"}</button>}
        <button type="button" data-go="" disabled={busy !== null} onClick={() => void run("copy", kind, paper, scale)}>
          {done?.what === "copy" ? <><Check size={15} aria-hidden="true" />Copied</> : busy === "copy" ? "Copying…" : <><Copy size={15} aria-hidden="true" />Copy</>}
        </button>
      </div>
    </div>
  );
}
