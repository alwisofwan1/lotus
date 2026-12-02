// Find on page for a Lotus Browser (Lotus Task #373). Runs inside the page, top frame only.
//
// Marks matches with the CSS Custom Highlight API: no element is added to the page, so a React
// page's DOM is left exactly as it was. Safari 17.2+ and WebView2 have it; without it the count
// and the scroll still work, only the colour is missing.
//
// globalThis.__lotusFind.run(query, step) → { count, index, capped }
//   step 0: a new search (or the same query again after the page changed); the current match is
//           the first one at or below the top of the window.
//   step 1 / -1: the next / previous match, wrapping round.
// globalThis.__lotusFind.clear() removes every mark.
(() => {
  if (globalThis.__lotusFind) return;

  const MAX = 1000;
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "SELECT"]);
  const ALL = "lotus-find";
  const CURRENT = "lotus-find-current";
  let state = { query: "", ranges: [], index: -1 };
  let sheet = null;

  const registry = () => (globalThis.CSS && globalThis.CSS.highlights) || null;

  const visible = (element) => {
    if (typeof element.checkVisibility === "function") return element.checkVisibility({ visibilityProperty: true });
    return element.getClientRects().length > 0;
  };

  const collect = (query) => {
    const ranges = [];
    const needle = query.toLowerCase();
    const root = document.body || document.documentElement;
    if (!root) return ranges;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        return !parent || SKIP.has(parent.tagName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    const seen = new Map();
    for (let node = walker.nextNode(); node && ranges.length < MAX; node = walker.nextNode()) {
      const text = node.data.toLowerCase();
      let at = text.indexOf(needle);
      if (at < 0) continue;
      const parent = node.parentElement;
      let shown = seen.get(parent);
      if (shown === undefined) {
        shown = visible(parent);
        seen.set(parent, shown);
      }
      if (!shown) continue;
      while (at >= 0 && ranges.length < MAX) {
        // toLowerCase can change a string's length for a few letters; such a match is skipped.
        if (at + needle.length <= node.length) {
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + needle.length);
          ranges.push(range);
        }
        at = text.indexOf(needle, at + needle.length);
      }
    }
    return ranges;
  };

  const paint = () => {
    const highlights = registry();
    const Highlight = globalThis.Highlight;
    if (!highlights || typeof Highlight !== "function") return;
    if (!sheet) {
      try {
        sheet = new CSSStyleSheet();
        sheet.replaceSync(
          `::highlight(${ALL}){background-color:rgba(255,212,0,.45);color:inherit}` +
            `::highlight(${CURRENT}){background-color:rgba(255,140,0,.85);color:#000}`,
        );
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      } catch {
        sheet = null;
      }
    }
    highlights.set(ALL, new Highlight(...state.ranges));
    const current = state.ranges[state.index];
    if (current) highlights.set(CURRENT, new Highlight(current));
    else highlights.delete(CURRENT);
  };

  const reveal = (range) => {
    const element = range.startContainer.parentElement;
    if (!element) return;
    const rect = range.getBoundingClientRect();
    const out = rect.top < 0 || rect.bottom > innerHeight || rect.left < 0 || rect.right > innerWidth;
    if (out || (rect.width === 0 && rect.height === 0)) element.scrollIntoView({ block: "center", inline: "nearest" });
  };

  /** The first match at or below the top of the window, or the first one. */
  const firstInView = (ranges) => {
    for (let i = 0; i < ranges.length; i += 1) {
      if (ranges[i].getBoundingClientRect().bottom >= 0) return i;
    }
    return 0;
  };

  // A range is live: when its text is removed it moves to the parent and collapses, so it still
  // looks connected. Such a range means the page changed under the search.
  const stale = () =>
    state.ranges.some((range) => range.collapsed || range.startContainer.nodeType !== Node.TEXT_NODE || !range.startContainer.isConnected);

  globalThis.__lotusFind = {
    run(query, step) {
      const text = String(query || "");
      if (!text.trim()) {
        this.clear();
        return { count: 0, index: -1, capped: false };
      }
      if (text !== state.query || step === 0 || stale()) {
        const ranges = collect(text);
        const keep = text === state.query && step !== 0;
        state = { query: text, ranges, index: ranges.length ? (keep ? Math.min(state.index, ranges.length - 1) : firstInView(ranges)) : -1 };
        if (keep && ranges.length && step) state.index = (state.index + step + ranges.length) % ranges.length;
      } else if (state.ranges.length && step) {
        state.index = (state.index + step + state.ranges.length) % state.ranges.length;
      }
      paint();
      if (state.index >= 0) reveal(state.ranges[state.index]);
      return { count: state.ranges.length, index: state.index, capped: state.ranges.length >= MAX };
    },
    clear() {
      state = { query: "", ranges: [], index: -1 };
      const highlights = registry();
      if (highlights) {
        highlights.delete(ALL);
        highlights.delete(CURRENT);
      }
    },
  };
})();
