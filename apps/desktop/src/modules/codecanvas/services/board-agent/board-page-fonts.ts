"use client";
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getActiveProjectLocation, getActiveProjectRootDir } from "../canvas-active-project";

/** The project's own fonts for a page (`src-tauri/src/board_fonts.rs`), and which font of the page is nowhere to be found. */
export interface PageFonts {
  css: string;
  missing: string[];
}

const NONE: PageFonts = { css: "", missing: [] };
const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[\w-]+|math|emoji|inherit|initial|unset|revert|-apple-system|blinkmacsystemfont)$/i;
const STACKS = [/font-family\s*:\s*([^;}<]+)/gi, /--[\w-]*font[\w-]*\s*:\s*([^;}<]+)/gi, /[\s;{"']font\s*:\s*[^;}<]*?\d[\d.]*(?:px|r?em|pt|%|vw|vh)(?:\s*\/\s*[\w.%]+)?\s+([^;}<]+)/gi];

/** The fonts a page asks for. `first`: the ones it wants, not what stands in for them. */
export function pageFamilies(html: string): { all: string[]; first: string[] } {
  const all = new Set<string>();
  const first = new Set<string>();
  for (const pattern of STACKS) {
    for (const [, stack] of html.matchAll(pattern)) {
      // A size or a weight in a variable called --font-… is no family.
      const names = stack.replace(/!important/i, "").split(",").map((n) => n.trim().replace(/^["']|["']$/g, "")).filter((n) => /^[a-z][\w -]*$/i.test(n) && !/^(bold|normal|medium|light|italic)$/i.test(n));
      const own = names.filter((n) => !GENERIC.test(n));
      own.forEach((n) => all.add(n));
      if (own[0] && own[0] === names[0]) first.add(own[0]);
    }
  }
  return { all: [...all], first: [...first] };
}

/** Letters beyond plain English: a font for Japanese comes in many parts, and only those the page needs are loaded. */
const specialChars = (html: string): string => [...new Set(html)].filter((c) => c.codePointAt(0)! > 0x7e).sort().join("");

let pen: CanvasRenderingContext2D | null = null;
/** A font the web view has gives words another width than both stand-ins. WebKit shows a page only the fonts of macOS, not those the user installed. */
function installed(family: string): boolean {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return true;
  const width = (font: string) => {
    pen!.font = `72px ${font}`;
    return pen!.measureText("mmmMMMwwwlli10O&@").width;
  };
  return ["monospace", "serif"].every((other) => width(`"${family}", ${other}`) !== width(other));
}

const loaded = new Map<string, PageFonts>();
const loading = new Map<string, Promise<PageFonts>>();

function load(key: string, cwd: string | null, all: string[], first: string[], chars: string): Promise<PageFonts> {
  const known = loaded.get(key);
  if (known) return Promise.resolve(known);
  const running = loading.get(key);
  if (running) return running;
  const found = cwd ? invoke<Array<{ family: string; css: string }>>("board_page_fonts", { cwd, families: all, chars }) : Promise.resolve([]);
  const next = found.catch((error: unknown) => {
    console.warn("[board-page] the project's fonts could not be read", error);
    return [];
  }).then((fonts) => {
    const have = new Set(fonts.map((f) => f.family));
    const result: PageFonts = { css: fonts.map((f) => f.css).join("\n"), missing: first.filter((name) => !have.has(name) && !installed(name)) };
    // One that is missing may be there on the next look: the user can add it, or be back online.
    if (result.missing.length === 0) {
      // Each entry holds whole fonts.
      if (loaded.size > 12) loaded.delete(loaded.keys().next().value!);
      loaded.set(key, result);
    }
    loading.delete(key);
    return result;
  });
  loading.set(key, next);
  return next;
}

/** While a page is being written its styles come in pieces; half a name is no font. */
const SETTLE_MS = 200;

function askOf(html: string) {
  const families = pageFamilies(html);
  const folder = getActiveProjectLocation() ? null : (getActiveProjectRootDir() ?? null);
  const special = specialChars(html);
  return { ...families, cwd: folder, chars: special, key: JSON.stringify([folder, families.all, families.first, special]) };
}

export function fontsOfPage(html: string): Promise<PageFonts> {
  const { key, cwd, all, first, chars } = askOf(html);
  return all.length === 0 ? Promise.resolve(NONE) : load(key, cwd, all, first, chars);
}

export function usePageFonts(html: string): PageFonts {
  const { key, cwd, all, first, chars } = useMemo(() => askOf(html), [html]);
  const [last, setLast] = useState<PageFonts>(NONE);
  const ready = loaded.get(key);
  useEffect(() => {
    if (all.length === 0) return;
    let live = true;
    const timer = setTimeout(() => void load(key, cwd, all, first, chars).then((fonts) => { if (live) setLast(fonts); }), loaded.has(key) ? 0 : SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` holds everything the others say
  }, [key]);
  return all.length === 0 ? NONE : (ready ?? last);
}
