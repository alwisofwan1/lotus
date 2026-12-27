/*
 * Lotus Browser — a Board page beside the page built from it: every part one can see, measured to a
 * tenth of a pixel. The two are written by different hands, so nothing here is about elements that
 * only hold others (src/modules/codecanvas/services/board-agent/board-compare.ts).
 *
 * Runs after design-describe.js, in a browser Lotus opened for this and closes after. Read by
 * page-proof.js while Lotus's own drawings are off the page.
 */
(() => {
  const D = globalThis.__lotusDescribe;
  if (!D || globalThis.__lotusParts) return;

  const MAX_PARTS = 600;
  const MAX_NODES = 6000;
  const SKIP = new Set(["script", "style", "noscript", "template", "link", "meta", "head", "title", "br", "option"]);
  /** What a dev server lays over the page. */
  const DEV = "nextjs-portal, vite-error-overlay, vercel-live-feedback, astro-dev-toolbar, #webpack-dev-server-client-overlay, #nuxt-devtools-container";
  const PICTURES = "img, svg, video, canvas, picture, iframe";
  const TICKS = "input[type=checkbox], input[type=radio], input[type=range], input[type=color]";
  const FIELDS = "input, textarea, select";

  const px = (n) => Math.round(n * 10) / 10;
  const two = (n) => Math.round(n).toString(16).padStart(2, "0");
  let paint;
  /** Any CSS colour as `#rrggbb`, or `#rrggbbaa` when one sees through it; "" for none. */
  const colour = (value) => {
    const rgb = /^rgba?\(\s*([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\s*\)$/.exec(value);
    let c = rgb && [+rgb[1], +rgb[2], +rgb[3], rgb[4] === undefined ? 255 : +rgb[4] * 255];
    if (!c) {
      if (!value || value === "transparent" || value === "none") return "";
      paint = paint || document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      if (!paint) return value;
      paint.clearRect(0, 0, 1, 1);
      paint.fillStyle = value;
      paint.fillRect(0, 0, 1, 1);
      c = paint.getImageData(0, 0, 1, 1).data;
    }
    return c[3] < 1 ? "" : `#${two(c[0])}${two(c[1])}${two(c[2])}${c[3] > 254 ? "" : two(c[3])}`;
  };
  const COLOURS = /(?:rgba?|hsla?|oklch|oklab|lch|lab|color)\([^()]*\)/g;
  /** Shadows and gradients with their colours as hex. Tailwind writes empty shadows in front of the real one. */
  const painted = (value) => {
    if (!value || value === "none") return "";
    return value.replace(COLOURS, (it) => colour(it) || "none").split(/,\s*(?![^(]*\))/).filter((it) => !it.startsWith("none ")).join(", ").slice(0, 300);
  };

  /** A round end is round, whether it was written as 22px, 50% or 9999px. */
  const radiusOf = (looks, rect) => {
    const most = Math.min(rect.width, rect.height) / 2;
    const all = ["top-left", "top-right", "bottom-right", "bottom-left"].map((corner) => {
      const value = looks.getPropertyValue(`border-${corner}-radius`).split(" ")[0];
      return px(Math.min(most, value.endsWith("%") ? (parseFloat(value) / 100) * rect.width : parseFloat(value) || 0));
    });
    return all.every((it) => it === all[0]) ? String(all[0]) : all.join(" ");
  };

  const wordsOf = (looks, color = looks.color) => ({
    size: px(parseFloat(looks.fontSize)),
    weight: looks.fontWeight,
    colour: colour(color),
    font: looks.fontFamily.split(",")[0].trim().replace(/^["']|["']$/g, "").slice(0, 60),
    spacing: px(parseFloat(looks.letterSpacing) || 0),
    line: /underline|line-through/.exec(looks.textDecorationLine || "")?.[0] ?? "",
    slant: looks.fontStyle === "normal" ? "" : looks.fontStyle,
  });

  const labelOf = (el) => D.clean(el.getAttribute("placeholder") || el.getAttribute("aria-label") || (el.labels && el.labels[0] ? el.labels[0].textContent : ""), 80);

  /** Around the letters themselves: a heading is as wide as its column, its words are not. */
  const inkOf = (el) => {
    const nodes = Array.from(el.childNodes).filter((node) => node.nodeType === 3 && node.data.trim() !== "");
    if (nodes.length === 0) return null;
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const node of nodes) {
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width === 0) continue;
        [left, top, right, bottom] = [Math.min(left, rect.left), Math.min(top, rect.top), Math.max(right, rect.right), Math.max(bottom, rect.bottom)];
      }
    }
    return right > left ? { words: D.clean(nodes.map((node) => node.data).join(" "), 200), rect: { x: left, y: top, width: right - left, height: bottom - top } } : null;
  };

  globalThis.__lotusParts = () => {
    // The one the page put the cursor in looks different from the one next to it.
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    document.querySelectorAll(DEV).forEach((el) => el.style.setProperty("display", "none", "important"));

    const parts = [];
    // Without one on html, the body's colour fills the window, however short the body is.
    let paper = [document.documentElement, document.body].filter(Boolean).map((el) => colour(getComputedStyle(el).backgroundColor)).find(Boolean) || "";
    let left = MAX_NODES;
    const add = (kind, tag, words, rect, looks) => {
      if (parts.length < MAX_PARTS) parts.push({ k: kind, t: tag.slice(0, 40), x: words, b: [rect.x + scrollX, rect.y + scrollY, rect.width, rect.height].map(px), l: looks });
    };
    const walk = (el, behind, seen) => {
      if (el.__lotusOwn || SKIP.has(el.localName) || left <= 0) return;
      const looks = getComputedStyle(el);
      if (looks.display === "none") return;
      left -= 1;
      const see = seen * parseFloat(looks.opacity || "1");
      if (see === 0) return;
      const rect = el.getBoundingClientRect();
      // One pixel large: words for screen readers only.
      const shown = looks.visibility === "visible" && rect.width > 1 && rect.height > 1;
      const tag = el.matches("button, [role=button], input[type=submit], input[type=button]") ? "button" : el.localName;
      let under = behind;
      if (shown) {
        const picture = el.matches(PICTURES);
        const fill = colour(looks.backgroundColor);
        const image = painted(looks.backgroundImage);
        const edge = parseFloat(looks.borderTopWidth) > 0 ? colour(looks.borderTopColor) : "";
        const line = ["left", "bottom", "right"].map((side) => (parseFloat(looks.getPropertyValue(`border-${side}-width`)) > 0 ? colour(looks.getPropertyValue(`border-${side}-color`)) : ""));
        const shadow = painted(looks.boxShadow);
        const lined = edge !== "" || line.some(Boolean);
        const covers = rect.left <= 0.5 && rect.top + scrollY <= 0.5 && rect.width >= document.documentElement.clientWidth - 1 && rect.height >= innerHeight - 1;
        if (covers && !picture && !lined) {
          // It fills the page: that is the page's own colour, whoever has it.
          if (fill) under = paper = fill;
          if (image) add("box", "body", "", rect, { image });
        } else if (picture || el.matches(TICKS)) {
          add("picture", tag, D.clean(el.getAttribute("alt") || el.getAttribute("aria-label") || "", 80), rect, { radius: radiusOf(looks, rect), ...(el.localName === "svg" ? { colour: colour(looks.color) } : {}), opacity: px(see * 10) / 10 });
        } else if ((fill && fill !== behind) || image || lined || shadow) {
          add("box", tag, el.matches(FIELDS) ? labelOf(el) : D.clean(el.textContent, 80), rect, {
            fill: fill || behind,
            image,
            radius: radiusOf(looks, rect),
            border: lined ? px(Math.max(...["top", "right", "bottom", "left"].map((side) => parseFloat(looks.getPropertyValue(`border-${side}-width`)) || 0))) : 0,
            edge: edge || line.find(Boolean) || "",
            shadow,
            opacity: px(see * 10) / 10,
          });
          if (fill) under = fill;
        }
        if (el.matches(FIELDS) && !el.matches(`${TICKS}, [type=submit], [type=button], [type=hidden]`)) {
          // Where its words start; the field's frame may be another element.
          const side = (name) => (parseFloat(looks.getPropertyValue(`padding-${name}`)) || 0) + (parseFloat(looks.getPropertyValue(`border-${name}-width`)) || 0);
          const inside = { x: rect.left + side("left"), y: rect.top + side("top"), width: 0, height: Math.max(0, rect.height - side("top") - side("bottom")) };
          const hint = el.getAttribute("placeholder") ? getComputedStyle(el, "::placeholder").color : looks.color;
          add("hint", "input", labelOf(el), inside, wordsOf(looks, hint));
        } else if (!picture) {
          const ink = inkOf(el);
          if (ink) add("text", tag, ink.words, ink.rect, wordsOf(looks));
        }
        if (picture) return;
      }
      for (const child of [...(el.shadowRoot ? el.shadowRoot.children : []), ...el.children]) walk(child, under, see);
    };
    if (document.body) walk(document.body, paper || "#ffffff", 1);
    const busy = (document.fonts && document.fonts.status === "loading") || Array.from(document.images).some((img) => !img.complete);
    return { parts, paper: paper || "#ffffff", busy };
  };
})();
