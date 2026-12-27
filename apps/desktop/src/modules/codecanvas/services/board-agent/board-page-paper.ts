import { pageDocument } from "./board-page-dom";
import { fontsOfPage } from "./board-page-fonts";

/**
 * A page without its paper, so what is on it can stand alone, like a sticker. Paper is a plain colour as large as the
 * page with nothing under it: the page's own, a box around everything, or a rectangle at the back of a drawing.
 */

const LOAD_MS = 5_000;
const seeThrough = (colour: string) => !colour || colour === "none" || colour === "transparent" || /^rgba\(.*,\s*0\)$/.test(colour);

/** From the back to the front, until the first thing that is no paper. */
export function paperOf(doc: Document, w: number, h: number): Array<{ el: HTMLElement | SVGElement; what: "background-color" | "fill" }> {
  const found: ReturnType<typeof paperOf> = [];
  const view = doc.defaultView!;
  for (const el of [doc.documentElement, doc.body, ...doc.body.querySelectorAll<HTMLElement | SVGElement>("*")]) {
    if (el.localName === "style") continue;
    const looks = view.getComputedStyle(el);
    if (looks.display === "none") continue;
    const rect = el.getBoundingClientRect();
    const root = el === doc.documentElement || el === doc.body;
    // What holds others has no size of its own at times, and what has none is not seen.
    if (!root && (rect.width === 0 || rect.height === 0)) continue;
    const covers = root || (rect.left <= w * 0.01 && rect.top <= h * 0.01 && rect.right >= w * 0.99 && rect.bottom >= h * 0.99);
    const drawn = "ownerSVGElement" in el && el.ownerSVGElement !== null;
    if (drawn) {
      if (el.localName === "g") continue;
      if (el.localName !== "rect" || !covers || !/^rgb/.test(looks.fill)) break;
      if (!seeThrough(looks.fill)) found.push({ el, what: "fill" });
      continue;
    }
    const words = [...el.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.trim());
    const image = looks.backgroundImage !== "" && looks.backgroundImage !== "none";
    const plain = !seeThrough(looks.backgroundColor);
    if (image || words || (plain && !covers) || /^(img|video|canvas|input|textarea|select|button|hr)$/.test(el.localName)) break;
    if (plain) found.push({ el, what: "background-color" });
  }
  return found;
}

/**
 * A page that moves would be caught at any moment, with half of it not there yet. What plays once goes to its end;
 * what goes on for ever stands as it is without the animation.
 */
export function standStill(doc: Document) {
  for (const animation of doc.getAnimations?.() ?? []) {
    try {
      if (animation.effect?.getComputedTiming().endTime !== Infinity) {
        animation.finish();
        animation.commitStyles();
      }
      animation.cancel();
    } catch {
      // A ::before has no style of its own to keep: it stands as it is without the animation.
    }
  }
  const style = doc.createElement("style");
  style.textContent = "*,*::before,*::after{animation:none!important;transition:none!important}";
  doc.body.append(style);
}

/** The page as it goes into a picture: standing still, and with `bare` without its paper. Laid out once, out of sight. */
export async function pageForPicture(html: string, w: number, h: number, bare: boolean): Promise<string> {
  const { css } = await fontsOfPage(html);
  const frame = document.createElement("iframe");
  // As on the Board: Lotus may read it, and it can run nothing.
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${w}px;height:${h}px;border:0;pointer-events:none`;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The page could not be read.")), LOAD_MS);
      frame.onload = () => { clearTimeout(timer); resolve(); };
      frame.srcdoc = pageDocument(html, css);
      document.body.append(frame);
    });
    const doc = frame.contentDocument;
    if (!doc?.body) throw new Error("The page could not be read.");
    standStill(doc);
    for (const { el, what } of bare ? paperOf(doc, w, h) : []) {
      if (el !== doc.documentElement) el.style.setProperty(what, "transparent", "important");
      else {
        // Only the body goes on from here.
        const style = doc.createElement("style");
        style.textContent = "html{background-color:transparent!important}";
        doc.body.append(style);
      }
    }
    return doc.body.outerHTML;
  } finally {
    frame.remove();
  }
}
