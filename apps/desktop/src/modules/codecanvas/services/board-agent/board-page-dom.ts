import { partLabel, type PagePart } from "./board-page";

/**
 * Agent HTML inside its frame. Three walls keep it there: the frame's sandbox runs no script, its own policy loads
 * nothing from anywhere, and what could try either is taken out before it goes in.
 */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
// No background on html: a body's own would then stop where the body ends, and white shows under it.
const BASE = "html{color-scheme:light}body{margin:0;font-family:system-ui,-apple-system,sans-serif}";
const BLOCKED = "script,iframe,frame,object,embed,link,meta,base,noscript,template";
const ADDRESS = new Set(["src", "srcset", "href", "xlink:href", "action", "formaction", "poster", "data", "ping"]);

/** The page as a body: its styles first, then what is on it. */
export function cleanPage(html: string): HTMLElement {
  const { head, body } = new DOMParser().parseFromString(html, "text/html");
  body.prepend(...head.querySelectorAll("style"));
  for (const el of body.querySelectorAll(BLOCKED)) el.remove();
  for (const el of [body, ...body.querySelectorAll("*")]) {
    for (const { name, value } of [...el.attributes]) {
      if (/^on/i.test(name)) el.removeAttribute(name);
      else if (ADDRESS.has(name.toLowerCase()) && !/^(#|data:image\/)/i.test(value.trim())) {
        // A link without an address would lose its link style.
        if (el.localName === "a" && name === "href") el.setAttribute(name, "#");
        else el.removeAttribute(name);
      }
    }
  }
  return body;
}

/** The whole document for `srcdoc`. */
export const pageDocument = (html: string, fonts = ""): string =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>${BASE}</style><style id="lotus-fonts">${fonts}</style></head>${cleanPage(html).outerHTML}</html>`;

/** The page as a file for a coding agent: no policy and no fonts, which it has in the project. */
export function pageFile(title: string, html: string): string {
  const name = document.createElement("title");
  name.textContent = title;
  return `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n${name.outerHTML}\n<style>${BASE}</style>\n</head>\n${cleanPage(html).outerHTML}\n</html>\n`;
}

/** Makes `from` the same as `to` and touches only what differs, so the rest of the page stands still. */
function morph(from: Element, to: Element) {
  if (from.isEqualNode(to)) return;
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name)) from.removeAttribute(name);
  for (const { name, value } of [...to.attributes]) if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  const old = [...from.childNodes];
  const next = [...to.childNodes];
  next.forEach((node, i) => {
    const was = old[i];
    if (!was) from.append(from.ownerDocument.importNode(node, true));
    else if (was.nodeName !== node.nodeName) was.replaceWith(from.ownerDocument.importNode(node, true));
    else if (was.nodeType === 1) morph(was as Element, node as Element);
    else if (was.nodeValue !== node.nodeValue) was.nodeValue = node.nodeValue;
  });
  for (const node of old.slice(next.length)) node.remove();
}

/** Gives the page its fonts. True when they are new, so the page may be laid out again once they are read. */
export function writeFonts(doc: Document, css: string): boolean {
  const sheet = doc.getElementById("lotus-fonts");
  if (!sheet || sheet.textContent === css) return false;
  sheet.textContent = css;
  return true;
}

const EASE_MS = 320;
/** Puts `html` in the frame. `ease`: the parts that change glide to their new look. */
export function writePage(doc: Document, html: string, ease: boolean): number {
  const next = cleanPage(html);
  if (doc.body.isEqualNode(next)) return 0;
  if (ease) {
    const glide = doc.createElement("style");
    glide.textContent = `body *{transition:all ${EASE_MS}ms cubic-bezier(.16,1,.3,1)!important}`;
    doc.head.append(glide);
    // Styles are read once with the glide on; without this the new look would start at its end.
    void doc.body.offsetHeight;
    setTimeout(() => glide.remove(), EASE_MS + 40);
  }
  morph(doc.body, next);
  return ease ? EASE_MS + 60 : 0;
}

const SEEN = "img,svg,picture,input,textarea,select,button,hr";
/** How far down a page that is still being written shows something: the lowest words, field or picture. */
export function writtenTo(doc: Document): number {
  let low = 0;
  for (const el of doc.body.querySelectorAll("*")) {
    if (el.localName === "style" || !(el.matches(SEEN) || [...el.childNodes].some((node) => node.nodeType === 3 && node.nodeValue?.trim()))) continue;
    low = Math.max(low, el.getBoundingClientRect().bottom);
  }
  return Math.ceil(low);
}

const isPart = (el: Element) => el.localName !== "style";

export function pathOf(el: Element): number[] {
  const path: number[] = [];
  for (let at: Element | null = el; at && at.localName !== "body"; at = at.parentElement) path.unshift([...(at.parentElement?.children ?? [])].indexOf(at));
  return path;
}

export function elementAt(doc: Document, path: readonly number[]): Element | null {
  let el: Element | undefined = doc.body;
  for (const i of path) el = el?.children[i];
  return el && el !== doc.body && isPart(el) ? el : null;
}

/** The part under a point of the page: the whole button, not the word in it. */
export function partUnder(doc: Document, x: number, y: number): Element | null {
  const el = doc.elementFromPoint(x, y);
  if (!el || el.localName === "body" || el.localName === "html") return null;
  return el.closest("button,a") ?? el.closest("svg") ?? el;
}

function hex(color: string): string {
  const [r, g, b] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return color.startsWith("rgb") ? `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}` : color;
}

/** The name the page itself has for a colour (`--brand`), else its hex. */
function colorName(doc: Document, color: string): string {
  const root = doc.documentElement;
  const css = [...doc.querySelectorAll("style")].map((s) => s.textContent ?? "").join("\n");
  const names = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map(([, name]) => name));
  const read = () => doc.defaultView?.getComputedStyle(root).color;
  const before = root.style.color;
  let found: string | null = null;
  for (const name of [...names].slice(0, 80)) {
    // An unusable value falls back to transparent, which is never the colour looked for.
    root.style.color = `var(${name}, transparent)`;
    if (read() === color) { found = name; break; }
  }
  root.style.color = before;
  if (!before) root.style.removeProperty("color");
  return found ?? hex(color);
}

const clear = (color: string) => color === "transparent" || /,\s*0\)$/.test(color);

export function describePart(nodeId: string, doc: Document, el: Element): PagePart {
  const box = el.getBoundingClientRect();
  const style = doc.defaultView!.getComputedStyle(el);
  const label = partLabel(el.localName);
  const filled = !clear(style.backgroundColor);
  const edged = parseFloat(style.borderTopWidth) > 0;
  const isBox = filled || edged || label === "Box" || label === "Picture";
  // White says little about an input; its line does.
  const color = !isBox ? style.color : filled && !(edged && style.backgroundColor === "rgb(255, 255, 255)") ? style.backgroundColor : edged ? style.borderTopColor : style.color;
  const px = (value: string) => Math.round(parseFloat(value) * 10) / 10 || 0;
  const note = isBox ? `radius ${px(style.borderTopLeftRadius)}, ${colorName(doc, color)}`
    : style.fontWeight === "400" ? `${px(style.fontSize)} px, ${colorName(doc, color)}` : `${px(style.fontSize)} px, weight ${style.fontWeight}`;
  return { nodeId, path: pathOf(el), label, note, color, x: box.x, y: box.y, w: Math.round(box.width), h: Math.round(box.height), html: el.outerHTML.slice(0, 1500) };
}
