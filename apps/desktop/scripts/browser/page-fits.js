/*
 * Lotus Browser — all sizes: what does not fit at the width the page has now, and where its parts
 * start, so the same part can stand side by side at every width (src/modules/browser/domain/page-sizes.ts).
 *
 * Runs after design-describe.js. Read by page-proof.js while Lotus's own drawings are off the page.
 */
(() => {
  const D = globalThis.__lotusDescribe;
  if (!D || globalThis.__lotusFits) return;

  const MAX_NODES = 6000;
  const MAX_FAULTS = 12;
  const MAX_BOXES = 8;
  const MAX_PLACES = 80;
  const SKIP = new Set(["script", "style", "noscript", "template", "link", "meta", "head", "title", "br", "option"]);
  const CONTENT = "img, svg, video, canvas, iframe, input, select, textarea, button";
  const PARTS = "h1, h2, h3, section, article, header, footer, form, table, main > *";

  const ownText = (el) => Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.data.trim() !== "");
  /** An empty box that sticks out is decoration. */
  const matters = (el) => el.textContent.trim() !== "" || el.matches(CONTENT) || el.querySelector(CONTENT) !== null;
  const onlyWords = (el) => el.textContent.trim() !== "" && Array.from(el.children).every((child) => getComputedStyle(child).display.startsWith("inline"));

  /** A filled or framed link is a button to the one who reads about it. */
  const tagOf = (el) => {
    if (el.localName !== "a") return el.localName.slice(0, 40);
    const looks = getComputedStyle(el);
    return D.hexOf(looks.backgroundColor) || parseFloat(looks.borderTopWidth) > 0 ? "button" : "a";
  };

  const faultsOf = (width, height) => {
    const found = [];
    const add = (kind, el, rect, right, over) => {
      const name = D.nameOf(el).slice(0, 80);
      const box = [rect.left + scrollX, rect.top + scrollY, right - rect.left, rect.height].map(Math.round);
      // Three plan buttons cut off the same way are one problem.
      const same = found.find((fault) => fault.kind === kind && fault.name === name);
      if (same) {
        same.over = Math.max(same.over, over);
        if (same.boxes.length < MAX_BOXES) same.boxes.push(box);
      } else if (found.length < MAX_FAULTS) found.push({ kind, tag: tagOf(el), name, selector: D.selectorFor(el).slice(0, 300), over, boxes: [box] });
    };
    let left = MAX_NODES;
    const walk = (el, clipped) => {
      if (el.__lotusOwn || SKIP.has(el.localName) || left <= 0) return;
      const looks = getComputedStyle(el);
      if (looks.display === "none" || looks.opacity === "0") return;
      left -= 1;
      const rect = el.getBoundingClientRect();
      const start = rect.left + scrollX;
      const placed = looks.position === "fixed" || looks.position === "absolute";
      // A drawer that waits beside the page is not a fault.
      if (placed && start >= width - 1) return;
      const holds = /hidden|clip|auto|scroll/.test(looks.overflowX);
      const seen = looks.visibility === "visible" && rect.width > 0 && rect.height > 0;
      if (seen && !clipped) {
        // Words can run past a box that itself fits.
        const right = !holds && ownText(el) && el.scrollWidth > el.clientWidth ? Math.max(rect.right, rect.left + el.scrollWidth) : rect.right;
        const over = Math.round(right + scrollX - width);
        if (over > 1 && matters(el)) return add("wide", el, rect, right, over);
      }
      // An ellipsis is a choice; a word sliced in half is not. A few pixels wide: for screen readers only.
      if (seen && /hidden|clip/.test(looks.overflowX) && looks.textOverflow !== "ellipsis" && el.clientWidth > 4 && el.scrollWidth > el.clientWidth + 1 && !el.matches("input, textarea, select") && onlyWords(el)) {
        return add("cut", el, rect, rect.right, el.scrollWidth - el.clientWidth);
      }
      // What a scroller or a carousel holds may be wider. A wrapper of the whole page is the page itself.
      const wrapper = /hidden|clip/.test(looks.overflowX) && rect.height >= height * 0.8;
      const inside = clipped || (holds && !wrapper && el !== document.body);
      for (const child of [...(el.shadowRoot ? el.shadowRoot.children : []), ...el.children]) walk(child, inside);
    };
    if (document.body) walk(document.body, false);
    return found;
  };

  /** Wider than this, and most of the page: a phone's form on a large screen. */
  const STRETCHED = { field: 720, button: 640 };
  const NO_FORM = "[type=search], [type=range], [type=checkbox], [type=radio], [type=file], [type=color], [role=searchbox], [role=combobox], [role=search] *";
  /** A guess, so it leaves out what is often this wide on purpose: a search field, a row one can press, a card. */
  const stretchedOf = (width) => {
    const kinds = {};
    for (const el of Array.from(document.querySelectorAll("input, select, button, a")).slice(0, MAX_NODES)) {
      const kind = el.matches("select, input:not([type=submit], [type=button], [type=reset])") ? "field" : "button";
      const rect = el.getBoundingClientRect();
      if (rect.width < Math.max(STRETCHED[kind], width * 0.6) || rect.height === 0 || rect.height > 80 || el.__lotusOwn) continue;
      const looks = getComputedStyle(el);
      if (looks.visibility !== "visible" || (el.checkVisibility && !el.checkVisibility({ opacityProperty: true }))) continue;
      if (kind === "field" && el.matches(NO_FORM)) continue;
      const centred = looks.display.includes("flex") || looks.display.includes("grid") ? looks.justifyContent === "center" || looks.justifyItems === "center" || looks.placeItems === "center" : looks.textAlign === "center";
      if (kind === "button" && !(centred && D.hexOf(looks.backgroundColor))) continue;
      const it = (kinds[kind] ??= { tag: kind === "field" ? "input" : "button", selectors: [], width: 0, boxes: [] });
      it.width = Math.max(it.width, Math.round(rect.width));
      if (it.selectors.length < 4) it.selectors.push(D.selectorFor(el).slice(0, 100));
      if (it.boxes.length < MAX_BOXES) it.boxes.push([rect.left + scrollX, rect.top + scrollY, rect.width, rect.height].map(Math.round));
    }
    return Object.values(kinds).map(({ selectors, ...it }) => ({ ...it, selector: selectors.join(", ") }));
  };

  /** The same element at another width has the same path. */
  const pathOf = (el) => {
    const parts = [];
    for (let at = el; at && at !== document.body; at = at.parentElement) {
      if (at.id) {
        parts.unshift(`#${at.id}`);
        break;
      }
      parts.unshift(at.parentElement ? Array.prototype.indexOf.call(at.parentElement.children, at) : 0);
    }
    return parts.join("/").slice(0, 200);
  };
  const placesOf = () => {
    const places = [];
    for (const el of document.querySelectorAll(PARTS)) {
      if (places.length >= MAX_PLACES) break;
      const rect = el.getBoundingClientRect();
      if (el.__lotusOwn || rect.width === 0 || rect.height === 0 || getComputedStyle(el).position === "fixed") continue;
      places.push([pathOf(el), Math.round(rect.top + scrollY)]);
    }
    return places;
  };

  globalThis.__lotusFits = (width, height) => ({ faults: faultsOf(width, height), stretched: stretchedOf(width), places: placesOf() });
})();
