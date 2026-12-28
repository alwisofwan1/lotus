/*
 * Lotus Browser — before / after: what the page looks like now, as data. Lotus reads it when notes
 * are sent and again when the work is done, and compares the two (src/modules/browser/domain/page-proof.ts).
 *
 * Runs after design-describe.js. `read` takes everything Lotus drew or tried out off the page and
 * leaves it off, so the picture Rust takes next shows the page itself; `done` puts it back.
 */
(() => {
  const D = globalThis.__lotusDescribe;
  if (!D || globalThis.__lotusProof) return;

  const MAX_NODES = 3000;
  const SKIP = new Set(["script", "style", "noscript", "template", "link", "meta", "head", "title", "br"]);
  /** The order is the order of `STYLES` in page-proof.ts. */
  const STYLES = ["color", "background-color", "background-image", "font-size", "font-weight", "font-family", "font-style", "letter-spacing", "text-transform", "text-decoration-line", "text-align", "padding-top", "padding-right", "padding-bottom", "padding-left", "margin-top", "margin-bottom", "column-gap", "row-gap", "border-top-left-radius", "border-top-width", "border-top-color", "box-shadow", "opacity", "flex-direction"];

  /** Without them a colour put back is still on its way when the picture is taken. */
  const still = (() => {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("*,*::before,*::after{transition:none!important}");
      return sheet;
    } catch {
      return null;
    }
  })();
  const hold = (on) => {
    if (!still || !document.adoptedStyleSheets) return;
    const rest = Array.from(document.adoptedStyleSheets).filter((sheet) => sheet !== still);
    document.adoptedStyleSheets = on ? [...rest, still] : rest;
  };
  let hidden = [];
  const bare = (on) => {
    hold(true);
    if (!on) globalThis.__lotusHover?.off();
    if (globalThis.__lotusDesign) globalThis.__lotusDesign.run({ do: "original", on, all: true });
    if (on) {
      hidden = [...document.documentElement.children, ...(document.body ? document.body.children : [])].filter((el) => el.__lotusOwn && el.localName !== "lotus-design").map((el) => [el, el.style.getPropertyValue("visibility"), el.style.getPropertyPriority("visibility")]);
      hidden.forEach(([el]) => el.style.setProperty("visibility", "hidden", "important"));
      return;
    }
    hidden.forEach(([el, value, priority]) => (value ? el.style.setProperty("visibility", value, priority) : el.style.removeProperty("visibility")));
    hidden = [];
    // The looks land before transitions may run again.
    void getComputedStyle(document.documentElement).color;
    if (document.body) void document.body.offsetHeight;
    hold(false);
  };

  const ownText = (el) => {
    let text = "";
    for (const node of el.childNodes) if (node.nodeType === 3) text += ` ${node.data}`;
    // A field's typed value stays out: it may be private.
    if (el.localName === "input" || el.localName === "textarea") text = el.getAttribute("placeholder") || "";
    if (el.localName === "img") text = (el.currentSrc || el.src || "").split(/[?#]/)[0].slice(-120);
    if (el.localName === "svg") text = `${el.innerHTML.length}`;
    return D.clean(text, 200);
  };

  /** What lies under and past the page: the root's fill, else the body's. */
  const paper = () => {
    const fills = [document.documentElement, document.body].map((el) => (el ? getComputedStyle(el).backgroundColor : ""));
    return fills.find((fill) => fill && fill !== "transparent" && !/^rgba\(.*, 0\)$/.test(fill)) || "";
  };

  const page = () => {
    const root = document.documentElement;
    return {
      url: location.href.slice(0, 2000),
      width: root.clientWidth,
      view: innerHeight,
      paper: paper(),
      height: Math.max(root.scrollHeight, document.body ? document.body.scrollHeight : 0),
    };
  };

  /** `marks`: for each note, the selectors of its elements. */
  const digest = (marks) => {
    const marked = new Map();
    marks.forEach((selectors, note) =>
      selectors.forEach((selector) => {
        try {
          const el = document.querySelector(selector);
          if (el) marked.set(el, [...(marked.get(el) || []), note]);
        } catch {
          // An odd selector: this note's element is not found.
        }
      }),
    );
    const styles = [];
    const known = new Map();
    let left = MAX_NODES;
    const walk = (el) => {
      if (el.__lotusOwn || SKIP.has(el.localName) || left <= 0) return null;
      const computed = getComputedStyle(el);
      if (computed.display === "none") return null;
      left -= 1;
      const looks = STYLES.map((name) => computed.getPropertyValue(name).trim().slice(0, 160));
      const key = looks.join("|");
      if (!known.has(key)) known.set(key, styles.push(looks) - 1);
      const box = el.getBoundingClientRect();
      const node = {
        t: el.localName.slice(0, 40),
        n: D.nameOf(el).slice(0, 80),
        x: ownText(el),
        s: known.get(key),
        b: [box.x + scrollX, box.y + scrollY, box.width, box.height].map(Math.round),
        c: [],
      };
      if (typeof el.id === "string" && el.id) node.i = el.id.slice(0, 80);
      if (el.matches(":hover, :focus")) node.h = 1;
      if (marked.has(el)) node.m = marked.get(el);
      if (el.localName === "svg") return node;
      for (const child of [...(el.shadowRoot ? el.shadowRoot.children : []), ...el.children]) {
        const inside = walk(child);
        if (inside) node.c.push(inside);
      }
      return node;
    };
    return { ...page(), root: document.body ? walk(document.body) : null, styles };
  };

  globalThis.__lotusProof = {
    STYLES,
    /** `fits`: what does not fit at this width (page-fits.js), instead of every element. `parts`: what one sees (page-parts.js), with `hover` as if the mouse is on all of it (page-hover.js). */
    read(marks, fits, parts, hover) {
      bare(true);
      try {
        if (parts) {
          const over = hover ? globalThis.__lotusHover.on() : {};
          return JSON.stringify({ ...page(), ...globalThis.__lotusParts(), ...over });
        }
        if (!fits) return JSON.stringify(digest(marks));
        const now = page();
        return JSON.stringify({ ...now, ...globalThis.__lotusFits(now.width, now.height) });
      } catch (error) {
        bare(false);
        throw error;
      }
    },
    done: () => bare(false),
  };
})();
