/*
 * Lotus Browser — what one element looks like, for `lotus_browser_inspect`: its box, its main
 * styles, its contrast, whether a click reaches it, and the React component that drew it.
 *
 * Runs after page-hands.js and canvas-inspect.js. Reads only; a field's value is never in it.
 */
(() => {
  const hands = globalThis.__lotusHands;
  const inspect = globalThis.__lotusInspect;
  const MAX_FOUND = 5;
  const STYLES = [
    "display", "position", "z-index", "box-sizing", "margin", "padding", "border", "border-radius", "color", "background-color",
    "background-image", "opacity", "box-shadow", "font-family", "font-size", "font-weight", "line-height", "letter-spacing", "text-align",
    "white-space", "overflow", "cursor", "visibility", "transform", "transition",
  ];
  const LAYOUT = ["flex-direction", "flex-wrap", "justify-content", "align-items", "gap", "grid-template-columns", "grid-template-rows"];
  // What says nothing about the element.
  const DULL = /^(none|normal|auto|static|visible|0px|start|1|0s|all|rgba\(0, 0, 0, 0\)|none 0px.*|0px none.*|all 0s.*)$/;

  const round = (n) => Math.round(n * 10) / 10;
  const text = (value, max) => inspect.redactSecrets(String(value || "").replace(/\s+/g, " ").trim().slice(0, max));

  // ── Contrast ─────────────────────────────────────────────────────────────
  const rgba = (value) => {
    const m = /^rgba?\(([^)]+)\)$/.exec(String(value || "").trim());
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [r, g, b, a].every(Number.isFinite) ? { r, g, b, a } : null;
  };
  const over = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const luminance = ({ r, g, b }) => {
    const part = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b);
  };

  /** Text against the first solid colour behind it. `null` over a picture, or a colour this cannot read. */
  const contrastOf = (el) => {
    const layers = [];
    for (let up = el; up; up = hands.parentOf(up)) {
      const style = hands.styleOf(up);
      if (style.backgroundImage && style.backgroundImage !== "none") return null;
      const color = rgba(style.backgroundColor);
      if (!color) return null;
      if (color.a > 0) layers.push(color);
      if (color.a === 1) break;
    }
    const ink = rgba(hands.styleOf(el).color);
    if (!ink) return null;
    const back = layers.reverse().reduce((under, top) => over(top, under), { r: 255, g: 255, b: 255, a: 1 });
    const [light, dark] = [luminance(over(ink, back)), luminance(back)].sort((a, b) => b - a);
    return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
  };

  // ── React ────────────────────────────────────────────────────────────────
  const fiberOf = (el) => {
    for (let up = el; up; up = hands.parentOf(up)) {
      const key = Object.keys(up).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (key) return up[key];
    }
    return null;
  };
  const nameOf = (type) => {
    if (!type || typeof type === "string") return "";
    const inner = type.render || (type.type && typeof type.type !== "string" ? type.type : null);
    return type.displayName || type.name || (inner && (inner.displayName || inner.name)) || "";
  };
  /** The nearest components, inside out. Short names are a production build's; they say nothing. */
  const componentsOf = (el) => {
    const names = [];
    let source = null;
    for (let fiber = fiberOf(el), i = 0; fiber && i < 200 && names.length < 6; fiber = fiber.return, i += 1) {
      const at = fiber._debugSource;
      if (!source && at && at.fileName) source = `${at.fileName}:${at.lineNumber}`;
      const name = String(nameOf(fiber.type));
      if (/^[A-Z]\w{2,}/.test(name) && !/^(Primitive|Slot)\b/.test(name) && names[names.length - 1] !== name) names.push(name.slice(0, 60));
    }
    return { names, source };
  };

  // ── One element ──────────────────────────────────────────────────────────
  const report = (el, extra) => {
    const style = hands.styleOf(el);
    const at = hands.box(el);
    const styles = {};
    const names = /flex|grid/.test(style.display) ? [...STYLES, ...LAYOUT] : STYLES;
    for (const name of names) {
      const value = style.getPropertyValue(name);
      if (value && !DULL.test(value)) styles[name] = value.slice(0, 200);
    }
    for (const name of extra) styles[name] = style.getPropertyValue(name).slice(0, 200);
    const { names: components, source } = componentsOf(el);
    const inView = at.left + at.width > 0 && at.top + at.height > 0 && at.left < innerWidth && at.top < innerHeight;
    // Off the view a click scrolls there first, so only a place in it says something.
    const { why } = inView ? hands.reach(el) : {};
    const own = Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.nodeValue.trim());
    const wide = el.scrollWidth - el.clientWidth;
    const tall = el.scrollHeight - el.clientHeight;
    return {
      element: el.tagName.toLowerCase(),
      ...(el.id ? { id: text(el.id, 80) } : {}),
      ...(typeof el.className === "string" && el.className.trim() ? { class: text(el.className, 300) } : {}),
      text: text(inspect.accessibleName(el), 120),
      box: { x: round(at.left), y: round(at.top), width: round(at.width), height: round(at.height) },
      styles,
      ...(own ? { contrast: contrastOf(el) } : {}),
      // Content that does not fit: cut off, or behind a scroll bar.
      ...(el.clientWidth && (wide > 1 || tall > 1) ? { overflowsBy: { x: Math.max(0, wide), y: Math.max(0, tall) } } : {}),
      ...(hands.isDisabled(el) ? { disabled: true } : {}),
      shown: hands.isShown(el),
      inView,
      ...(why ? { click: `Does not reach it: ${why}.` } : {}),
      ...(components.length ? { components } : {}),
      ...(source ? { source: text(source, 300) } : {}),
    };
  };

  /** One element by `ref` or `label`, or up to five by CSS `selector`. */
  const run = (requestId, { ref, label, selector, styles } = {}) => {
    const base = { action: "action-result", requestId, ok: false };
    const extra = (Array.isArray(styles) ? styles : []).map(String).filter((name) => /^-{0,2}[a-z][\w-]*$/i.test(name)).slice(0, 20);
    let els = [];
    let total = 1;
    if (selector) {
      try {
        els = hands.queryAll(String(selector));
      } catch {
        return { ...base, error: `"${text(selector, 80)}" is not a CSS selector.` };
      }
      total = els.length;
      if (!total) return { ...base, error: `Nothing on the page matches ${text(selector, 80)}.` };
    } else {
      const found = inspect.resolveTarget({ ref, label });
      if (found.error) return { ...base, error: inspect.redactSecrets(found.error) };
      els = [found.el];
    }
    return { ...base, ok: true, total, viewport: { width: innerWidth, height: innerHeight }, elements: els.slice(0, MAX_FOUND).map((el) => report(el, extra)) };
  };

  globalThis.__lotusElement = { run };
})();
