/*
 * Lotus Browser — Design Mode, part 1: what an element is (a selector that finds it again, its
 * component, styles and HTML) and which of its looks a note can change.
 *
 * Runs before design-mode.js. No import/export, everything hangs off `globalThis.__lotusDescribe`,
 * so the same file runs in the page and under jsdom.
 */
(() => {
  if (globalThis.__lotusDescribe) return;

  const clean = (value, max) => String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
  const escapeId = (value) => (globalThis.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/[^\w-]/g, "\\$&"));
  const count = (root, selector) => {
    try {
      return root.querySelectorAll(selector).length;
    } catch {
      return 0;
    }
  };

  /** The shortest path that finds this element and no other, so a note survives a reload. */
  const selectorFor = (el) => {
    const root = el.getRootNode();
    const byId = (node) => (node.id && count(root, `#${escapeId(node.id)}`) === 1 ? `#${escapeId(node.id)}` : null);
    const own = byId(el);
    if (own) return own;
    const testId = el.getAttribute("data-testid");
    if (testId && count(root, `[data-testid=${JSON.stringify(testId)}]`) === 1) return `[data-testid=${JSON.stringify(testId)}]`;
    const parts = [];
    for (let at = el; at && at.nodeType === 1; at = at.parentElement) {
      const id = at === el ? null : byId(at);
      if (id) {
        parts.unshift(id);
        break;
      }
      const tag = at.localName;
      const classes = Array.from(at.classList).filter((name) => /^[a-zA-Z][\w-]*$/.test(name)).slice(0, 2);
      const twins = at.parentElement ? Array.from(at.parentElement.children).filter((child) => child.localName === tag) : [];
      parts.unshift([tag, ...classes].join(".") + (twins.length > 1 ? `:nth-of-type(${twins.indexOf(at) + 1})` : ""));
      if (count(root, parts.join(" > ")) === 1) break;
    }
    return parts.join(" > ");
  };

  const nameOf = (el) => {
    const first = Array.from(el.classList).find((name) => /^[a-zA-Z][\w-]*$/.test(name));
    return el.localName + (first ? `.${first}` : "");
  };

  /** An element whose content is words only: its text can be sized, coloured and rewritten. */
  const onlyText = (el) =>
    el.childNodes.length > 0 && Array.from(el.childNodes).every((node) => node.nodeType === 3 || node.nodeType === 8) && el.textContent.trim() !== "";

  const textOf = (el) => {
    // A field's typed value stays out: it may be private.
    const label = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("placeholder") || el.getAttribute("title");
    return clean(label || el.innerText || el.textContent, 120);
  };

  /** On a React dev build, the component that drew the element. */
  const componentOf = (el) => {
    try {
      const key = Object.keys(el).find((name) => name.startsWith("__reactFiber$"));
      for (let fiber = key ? el[key] : null, hops = 0; fiber && hops < 40; fiber = fiber.return, hops++) {
        const type = fiber.type;
        const name = type && typeof type !== "string" ? type.displayName || type.name : "";
        if (name && /^[A-Z]/.test(name)) return clean(name, 80);
      }
    } catch {
      // Not React, or a build that hides it.
    }
    return "";
  };

  const STYLES = ["display", "position", "width", "height", "margin", "padding", "gap", "color", "background-color", "font-family", "font-size", "font-weight", "line-height", "text-align", "border", "border-radius", "box-shadow", "opacity"];
  const PLAIN = ["", "none", "normal", "auto", "0px", "rgba(0, 0, 0, 0)", "static", "1"];
  const stylesOf = (el) => {
    const computed = getComputedStyle(el);
    const styles = {};
    for (const name of STYLES) {
      const value = computed.getPropertyValue(name).trim();
      if (!PLAIN.includes(value) && !value.startsWith("0px none")) styles[name] = value.slice(0, 120);
    }
    return styles;
  };

  const htmlOf = (el) => {
    // A whole page section is copied without its content: only the first 600 letters are sent.
    const copy = el.cloneNode(el.querySelectorAll("*").length < 400);
    // A typed or prefilled value may be private; the agent needs the shape, not the data.
    for (const field of [copy, ...copy.querySelectorAll("input, textarea")]) {
      if (field.matches("input")) field.removeAttribute("value");
      else if (field.matches("textarea")) field.textContent = "";
    }
    const html = clean(copy.outerHTML, 601);
    return html.length > 600 ? `${html.slice(0, 600)}…` : html;
  };

  const boxOf = (el) => {
    const rect = el.getBoundingClientRect();
    return { x: Math.round(rect.x + scrollX), y: Math.round(rect.y + scrollY), width: Math.round(rect.width), height: Math.round(rect.height) };
  };

  const describe = (el) => ({
    selector: selectorFor(el),
    tag: el.localName,
    name: clean(nameOf(el), 80),
    text: textOf(el),
    component: componentOf(el),
    styles: stylesOf(el),
    html: htmlOf(el),
    box: boxOf(el),
  });

  // ── Colours ──────────────────────────────────────────────────────────────
  const two = (n) => Math.round(n).toString(16).padStart(2, "0");
  let paint;
  /** Any CSS colour as `#rrggbb`; null when it is see-through or not a colour. */
  const hexOf = (color) => {
    const value = String(color || "").trim();
    const rgb = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+%?))?\s*\)$/.exec(value);
    if (rgb) return rgb[4] !== undefined && parseFloat(rgb[4]) === 0 ? null : `#${two(+rgb[1])}${two(+rgb[2])}${two(+rgb[3])}`;
    if (/^#[\da-f]{6}$/i.test(value)) return value.toLowerCase();
    if (!value || value === "transparent") return null;
    // oklch(), color-mix(), names: the canvas knows them all.
    try {
      paint = paint || document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      if (!paint) return null;
      paint.fillStyle = "#010203";
      paint.fillStyle = value;
      if (paint.fillStyle === "#010203") return null;
      paint.clearRect(0, 0, 1, 1);
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
      return a === 0 ? null : `#${two(r)}${two(g)}${two(b)}`;
    } catch {
      return null;
    }
  };

  const MAX_SWATCHES = 6;
  const LEADING = /brand|primary|accent|ink|text|foreground/i;
  /** The page's own colours: the custom properties it sets on its root, best guesses first. */
  const swatches = () => {
    const names = new Set();
    const collect = (rules) => {
      for (const rule of rules) {
        if (rule.selectorText && /(^|,)\s*(:root|html|body)\b/.test(rule.selectorText)) {
          for (const name of Array.from(rule.style)) if (name.startsWith("--")) names.add(name);
        } else if (rule.cssRules && names.size < 400) collect(rule.cssRules);
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        collect(sheet.cssRules);
      } catch {
        // A sheet from another site: not ours to read.
      }
    }
    const root = getComputedStyle(document.body || document.documentElement);
    const found = [];
    for (const name of [...names].sort((a, b) => Number(LEADING.test(b)) - Number(LEADING.test(a)))) {
      if (!/^--[\w-]{1,60}$/.test(name)) continue;
      const raw = root.getPropertyValue(name).trim();
      // "222 47% 11%": the parts of an hsl(), as shadcn themes write them.
      const parts = /^[\d.]+(deg)?\s+[\d.]+%\s+[\d.]+%$/.test(raw);
      const hex = raw && !/^[\d.]+(px|rem|em|%|s|ms)?$/.test(raw) ? hexOf(parts ? `hsl(${raw})` : raw) : null;
      if (hex && !found.some((swatch) => swatch.hex === hex)) found.push({ name, hex, css: parts ? `hsl(var(${name}))` : `var(${name})` });
      if (found.length === MAX_SWATCHES) break;
    }
    return found;
  };

  // ── What a note can change ───────────────────────────────────────────────
  const LOOKS = {
    paddingX: { css: ["padding-left", "padding-right"], unit: "px" },
    paddingY: { css: ["padding-top", "padding-bottom"], unit: "px" },
    gap: { css: ["gap"], unit: "px" },
    radius: { css: ["border-radius"], unit: "px" },
    size: { css: ["font-size"], unit: "px" },
    weight: { css: ["font-weight"], unit: "" },
    ink: { css: ["color"], color: true },
    fill: { css: ["background-color"], color: true },
  };
  const read = (el, key) => {
    const look = LOOKS[key];
    // `gap` and `border-radius` are short for several; the first of them is what the page shows.
    const name = key === "gap" ? "column-gap" : key === "radius" ? "border-top-left-radius" : look.css[0];
    const value = getComputedStyle(el).getPropertyValue(name);
    if (look.color) return hexOf(value);
    return Math.round(parseFloat(value)) || 0;
  };

  globalThis.__lotusDescribe = { clean, selectorFor, nameOf, onlyText, describe, hexOf, swatches, LOOKS, read };
})();
