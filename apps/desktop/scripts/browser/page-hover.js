/*
 * Lotus Browser — the page as if the mouse is on every part of it, for a picture. There is no mouse:
 * `:hover` in the page's own rules also takes a mark Lotus sets, so no event reaches the page's
 * scripts and nothing they do on a mouse (open, send) happens. A look that a script gives is not seen.
 *
 * Runs before page-proof.js, in a browser Lotus opened for this and closes after.
 */
(() => {
  if (globalThis.__lotusHover) return;

  const MARK = "data-lotus-hover";
  const MAX_NODES = 6000;

  const everywhere = (root, found = []) => {
    for (const el of root.querySelectorAll("*")) {
      if (found.length >= MAX_NODES) break;
      if (el.__lotusOwn) continue;
      found.push(el);
      if (el.shadowRoot) everywhere(el.shadowRoot, found);
    }
    return found;
  };

  /** A pseudo-class and an attribute weigh the same, so each rule wins and loses as before. */
  const open = (rules) => {
    for (const rule of rules) {
      const selector = rule.selectorText;
      if (selector && selector.includes(":hover") && !selector.includes(MARK)) {
        // `.hover\:bg-red:hover`: the first is a name.
        rule.selectorText = selector.replace(/(\\?):hover(?![\w-])/g, (all, name) => (name ? all : `:is(:hover, [${MARK}])`));
      }
      if (rule.styleSheet) read(rule.styleSheet);
      else if (rule.cssRules) open(rule.cssRules);
    }
  };
  let blind = false;
  const read = (sheet) => {
    try {
      open(sheet.cssRules);
    } catch {
      // From another address: a page may not read it.
      blind = true;
    }
  };

  const hides = (el) => {
    const looks = getComputedStyle(el);
    return looks.display === "none" || looks.visibility !== "visible";
  };
  let marked = [];
  let shut = [];

  const off = () => {
    marked.forEach((el) => el.removeAttribute(MARK));
    shut.forEach(([el, value, priority]) => (value ? el.style.setProperty("display", value, priority) : el.style.removeProperty("display")));
    marked = [];
    shut = [];
  };

  /** `blind`: some styles could not be read. `opens`: menus and tips that open on a mouse; they stay shut, or they would cover the page. */
  globalThis.__lotusHover = {
    on() {
      off();
      blind = false;
      const all = everywhere(document);
      const roots = [document, ...all.map((el) => el.shadowRoot).filter(Boolean)];
      for (const root of roots) for (const sheet of [...root.styleSheets, ...(root.adoptedStyleSheets || [])]) read(sheet);
      const hidden = all.filter(hides);
      marked = all;
      marked.forEach((el) => el.setAttribute(MARK, ""));
      for (const el of hidden) {
        if (hides(el) || !/^(absolute|fixed)$/.test(getComputedStyle(el).position)) continue;
        shut.push([el, el.style.getPropertyValue("display"), el.style.getPropertyPriority("display")]);
        el.style.setProperty("display", "none", "important");
      }
      return { blind, opens: shut.length > 0 };
    },
    off,
  };
})();
