"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Paper, Piece, PictureKind, Scene } from "../services/board-agent/board-export";
import { fontRules } from "../services/board-agent/board-export-text";
import { copyPicture, dataUrl, printKey, printOf, savePicture } from "../services/board-agent/board-export-files";
import { printPng, scenePng, sceneSvg, type Print } from "../services/board-agent/board-export-paint";

/** How large a small picture on the shelf is drawn: its seat is 48 px high, on a screen with two dots a px. */
const THUMB = 96;
/** A page in an SVG is a picture: this many dots a px. */
const PAGE_SCALE = 2;

const says = (error: unknown) => (error instanceof Error ? error.message : String(error));
type Done = { what: "copy" } | { what: "save"; path: string };

/** Makes the picture. The pages in it are looked at as soon as it opens, so Copy has them. */
export function useExportPicture({ scene, boardId, cwd, file, bare }: { scene: Scene | null; boardId: string; cwd: string | null; file: string; /** Pages without their paper. */ bare: boolean }) {
  const [thumbs, setThumbs] = useState<ReadonlyMap<string, string>>(new Map());
  /** Pages without their paper, large enough for the stage. */
  const [cuts, setCuts] = useState<ReadonlyMap<string, { of: string; url: string }>>(new Map());
  const [busy, setBusy] = useState<Done["what"] | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const held = useMemo(() => scene?.pieces.filter((it) => it.page || it.asset) ?? [], [scene]);
  const key = held.map((it) => `${it.id} ${printKey(it)}`).join("\n");
  useEffect(() => {
    let live = true;
    const scale = scene ? THUMB / scene.box.h : 1;
    for (const piece of held) {
      void printOf(boardId, cwd, piece, false)?.then((print) => printPng(print, piece.box.w, piece.box.h, scale)).then(dataUrl).then((url) => {
        if (live) setThumbs((was) => new Map(was).set(piece.id, url));
      }).catch((error: unknown) => {
        console.warn("[board-export] a page could not be drawn", error);
        if (live) setFailed(`A page could not be drawn: ${says(error)}`);
      });
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds what the pages are; moving a shape asks for no new picture
  }, [key, boardId, cwd]);

  useEffect(() => {
    if (!bare) return;
    let live = true;
    for (const piece of held.filter((it) => it.page)) {
      void printOf(boardId, cwd, piece, true)?.then((print) => printPng(print, piece.box.w, piece.box.h, PAGE_SCALE)).then(dataUrl).then((url) => {
        if (live) setCuts((was) => new Map(was).set(piece.id, { of: printKey(piece), url }));
      }).catch((error: unknown) => {
        console.warn("[board-export] a page keeps its paper", error);
        if (live) setFailed(says(error));
      });
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as above
  }, [key, boardId, cwd, bare]);

  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), done.what === "save" ? 4_000 : 1_700);
    return () => clearTimeout(timer);
  }, [done]);

  const draw = async (kind: PictureKind, paper: Paper, scale: number): Promise<Blob> => {
    const prints = new Map<string, Print>(await Promise.all(held.map(async (it) => [it.id, (await printOf(boardId, cwd, it, bare))!] as const)));
    if (kind === "png") return scenePng(scene!, paper, scale, prints);
    const pictures = new Map(await Promise.all(held.map(async (it) => [it.id, await dataUrl(await printPng(prints.get(it.id)!, it.box.w, it.box.h, PAGE_SCALE))] as const)));
    return new Blob([sceneSvg(scene!, paper, await fontRules(scene!), pictures)], { type: "image/svg+xml" });
  };

  const run = async (what: Done["what"], kind: PictureKind, paper: Paper, scale: number) => {
    if (!scene || busy) return;
    setBusy(what);
    setDone(null);
    setFailed(null);
    try {
      const blob = await draw(kind, paper, scale);
      // Closed while it was drawn: the user does not want it any more.
      if (!alive.current) return;
      if (what === "copy") {
        await copyPicture(kind, blob);
        setDone({ what });
      } else setDone({ what, path: await savePicture(file, kind, blob) });
      setFlash((n) => n + 1);
    } catch (error) {
      console.warn("[board-export]", error);
      setFailed(says(error));
    } finally {
      setBusy(null);
    }
  };

  /** The page as it will be without its paper; null until it is drawn. */
  const cutOf = (piece: Piece) => {
    const cut = cuts.get(piece.id);
    return piece.page && cut?.of === printKey(piece) ? cut.url : null;
  };
  const cutting = bare && !failed && held.some((it) => it.page && !cutOf(it));

  return { thumbs, cutOf, cutting, busy, done, failed, flash, run, forget: () => { setDone(null); setFailed(null); }, fail: (error: unknown) => setFailed(says(error)) };
}
