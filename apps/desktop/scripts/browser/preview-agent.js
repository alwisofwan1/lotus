// The agent's hand in a Chat or Code browser (audit step 7b). Runs after canvas-inspect.js, which
// owns refs and the actions themselves; this file adds what the human sees and the safety check:
//
//   prepare(requestId, action, who): finds the element, glides a named cursor to it, and says
//     whether it is a password, payment or file step (those always ask the human first).
//   perform(requestId, action, who, budgetMs): runs the action, leaves a short trace, rests the
//   cursor. `budgetMs` is how long Lotus waits for the reply: the page answers within it.
//   check(requestId, cond): the page's readyState, and whether a text shows (`text`) or has gone
//     (`textGone`); a found text is marked for a moment. For `lotus_browser_wait_for`.
//   send(payload): the reply, through a hidden frame, so it never cancels a navigation the action
//     itself started (a click on a link). A page whose CSP refuses the frame falls back to a
//     top-level navigation, which the app cancels too.
//
// The cursor is drawn in a closed shadow root on <html>, outside <body>, so the agent's own page
// snapshot never sees it, and it never takes a click (pointer-events: none).
(() => {
  const VERSION = 5;
  if (globalThis.__lotusAgent && globalThis.__lotusAgent.version === VERSION) return;

  const SCHEME = "lotus-browser-annotation://selected?payload=";
  const SENSITIVE_TONE = "#b45309";
  const REST_MS = 2200;
  // How long a click, a key or a submit may take to start moving the page before the reply.
  const MOVE_SETTLE_MS = 320;
  // A single-page app changes the address first and draws the new content later. The page counts
  // as settled once its DOM has not changed for QUIET_MS; a page that never stops (a ticker, a
  // feed) is given up on after QUIET_CAP_MS.
  const QUIET_MS = 400;
  const QUIET_CAP_MS = 2500;
  // Measured 2026-12-04 (#380): YouTube draws a watch page for 0.3–2.3 s after a click, and Lotus
  // gave up at 1.8 s while the page was fine. So the wait ends in time to answer: this much is kept
  // for the snapshot and the trip back to Lotus (both measured under 100 ms).
  const REPLY_RESERVE_MS = 250;

  // ── When the page last changed ───────────────────────────────────────────
  // Our own nodes (the cursor host, the reply iframe) carry __lotusOwn and do not count.
  const own = (node) => Boolean(node && node.__lotusOwn);
  const ours = (record) =>
    record.type === "childList" &&
    [...record.addedNodes, ...record.removedNodes].length > 0 &&
    [...record.addedNodes, ...record.removedNodes].every(own);
  const changes = { last: performance.now() };
  try {
    const old = globalThis.__lotusAgentChanges;
    if (old && old.observer) old.observer.disconnect();
    changes.observer = new MutationObserver((records) => {
      if (records.some((record) => !ours(record))) changes.last = performance.now();
    });
    changes.observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    globalThis.__lotusAgentChanges = changes;
  } catch {
    // No observer: quietMs then counts from now, and every wait ends at its cap.
  }
  const quietMs = () => Math.round(performance.now() - changes.last);

  /** Resolves when the DOM has been still for `quiet` ms, or after `cap` ms. True when it went quiet. */
  const waitQuiet = (quiet = QUIET_MS, cap = QUIET_CAP_MS) =>
    new Promise((resolve) => {
      const end = performance.now() + cap;
      const tick = () => {
        const still = quietMs();
        if (still >= quiet) return resolve(true);
        if (performance.now() >= end) return resolve(false);
        setTimeout(tick, Math.max(30, Math.min(quiet - still, end - performance.now())));
      };
      tick();
    });

  /** The page shows some text. A skeleton screen (grey boxes while an app loads) shows none. */
  const hasContent = () => {
    const body = document.body;
    if (!body) return false;
    const text = typeof body.innerText === "string" ? body.innerText : body.textContent;
    return String(text || "").trim().length > 0;
  };

  const send = (payload) => {
    const url = SCHEME + encodeURIComponent(JSON.stringify(payload));
    try {
      const frame = document.createElement("iframe");
      frame.__lotusOwn = true;
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "display:none!important";
      const onViolation = (event) => {
        if (String(event.blockedURI || "").startsWith("lotus-browser-annotation")) location.href = url;
      };
      document.addEventListener("securitypolicyviolation", onViolation, { once: true });
      frame.src = url;
      (document.body || document.documentElement).appendChild(frame);
      setTimeout(() => {
        frame.remove();
        document.removeEventListener("securitypolicyviolation", onViolation);
      }, 1500);
    } catch {
      location.href = url;
    }
  };

  // ── What always asks ─────────────────────────────────────────────────────
  const PAYMENT = /\bcc-|card.?(number|no\b|num)|cardnumber|credit.?card|\bcvv|\bcvc|\bcsc\b|security.?code|expir|\bexp.?(date|month|year)/;
  const SECRET = /one-time-code|current-password|new-password|\botp\b|one.?time|passcode|\bpin\b|2fa|mfa|totp|verification.?code|auth(entication)?.?code/;

  const textOf = (el) => (el && (el.innerText || el.textContent)) || "";
  const labelText = (el) => textOf(el.labels && el.labels[0]);
  const clean = (value, max) => String(value || "").trim().replace(/\s+/g, " ").slice(0, max);
  const fieldName = (el) =>
    clean(el.getAttribute("aria-label") || labelText(el) || el.getAttribute("placeholder") || el.getAttribute("name") || el.id, 40);
  const elementName = (el) =>
    clean(el.getAttribute("aria-label") || textOf(el) || el.value || el.getAttribute("title") || fieldName(el), 28);
  const hints = (el) =>
    [el.getAttribute("name"), el.id, el.getAttribute("placeholder"), el.getAttribute("aria-label"), el.getAttribute("autocomplete"), labelText(el)]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

  const sensitiveField = (el) => {
    if (!el || !el.tagName) return null;
    const type = String(el.getAttribute("type") || "").toLowerCase();
    if (el.tagName === "INPUT" && type === "file") return "file";
    if (el.tagName === "INPUT" && type === "password") return "password";
    const said = hints(el);
    if (PAYMENT.test(said)) return "payment";
    if (SECRET.test(said)) return "password";
    return null;
  };

  const fileStep = (el) => {
    if (!el || !el.closest) return null;
    if (el.tagName === "INPUT" && String(el.type).toLowerCase() === "file") return "upload a file";
    const label = el.closest("label");
    if (label && label.control && String(label.control.type).toLowerCase() === "file") return "upload a file";
    const link = el.closest("a[download]");
    if (link) return `download “${clean(link.getAttribute("download") || textOf(link) || "a file", 40)}”`;
    return null;
  };

  // ── The cursor ───────────────────────────────────────────────────────────
  const CSS = `
    .c { position: fixed; left: 0; top: 0; z-index: 2; opacity: 0; will-change: transform;
      transition: transform 360ms cubic-bezier(.45,.05,.25,1), opacity 220ms ease; }
    .c.on { opacity: 1; }
    .c svg { width: 18px; height: 18px; display: block; filter: drop-shadow(0 1px 1.5px rgba(0,0,0,.28)); }
    .c path { fill: var(--agent); stroke: #fff; stroke-width: 1.6; stroke-linejoin: round; }
    .name { position: absolute; left: 14px; top: 15px; white-space: nowrap; display: inline-flex; gap: 5px; align-items: center;
      font: 600 11px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; letter-spacing: 0;
      color: #fff; background: var(--agent); padding: 3px 8px 3px 7px; border-radius: 4px 10px 10px 10px;
      box-shadow: 0 2px 6px rgba(0,0,0,.18); }
    .name em { font-style: normal; font-weight: 500; opacity: .86; }
    .name em:empty { display: none; }
    .ripple { position: fixed; z-index: 1; width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%;
      border: 2px solid var(--agent); animation: ripple 620ms ease-out forwards; }
    .fill { position: fixed; z-index: 1; border-radius: 5px; background: var(--agent); opacity: .16; animation: fade 1400ms ease-out forwards; }
    .found { position: fixed; z-index: 1; border-radius: 4px; background: rgba(43,116,64,.16);
      box-shadow: 0 0 0 2px rgba(43,116,64,.6); animation: fade 1600ms ease-out 400ms forwards; }
    .halo { position: fixed; z-index: 1; border-radius: 6px; box-shadow: 0 0 0 2px var(--agent), 0 0 0 6px color-mix(in srgb, var(--agent) 22%, transparent); }
    @keyframes ripple { from { opacity: .9; transform: scale(.4); } to { opacity: 0; transform: scale(1.6); } }
    @keyframes fade { from { opacity: .2; } to { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) {
      .c { transition: opacity 120ms linear; }
      .ripple, .fill { animation-duration: 1ms; }
    }`;

  const ui = () => {
    const old = globalThis.__lotusAgentUi;
    if (old && old.host.isConnected) return old;
    const host = document.createElement("lotus-agent-cursor");
    host.__lotusOwn = true;
    host.setAttribute("aria-hidden", "true");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;display:block";
    const root = host.attachShadow({ mode: "closed" });
    // Built node by node: a page that enforces Trusted Types (YouTube) throws on any innerHTML
    // assignment, "This assignment requires a TrustedHTML", and every action failed there.
    const SVG = "http://www.w3.org/2000/svg";
    const style = document.createElement("style");
    style.textContent = CSS;
    const cursor = document.createElement("div");
    cursor.className = "c";
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", "M4 2.5l15 8.2-6.3 1.6-3.1 6.2z");
    svg.appendChild(path);
    const name = document.createElement("span");
    name.className = "name";
    name.append(document.createElement("b"), document.createElement("em"));
    cursor.append(svg, name);
    root.append(style, cursor);
    document.documentElement.appendChild(host);
    const made = { host, root, cursor: root.querySelector(".c"), pos: old ? old.pos : null, timer: 0, halo: null };
    globalThis.__lotusAgentUi = made;
    return made;
  };

  const paint = (u, color) => u.host.style.setProperty("--agent", color);

  /** Where the cursor points on `el`: a field near its start, anything else its middle. */
  const pointOn = (el, kind) => {
    const r = el.getBoundingClientRect();
    const typing = kind === "type" || kind === "fill_form";
    return {
      x: Math.round(typing ? r.left + Math.min(18, r.width / 2) : r.left + r.width / 2),
      y: Math.round(r.top + r.height / 2),
    };
  };

  const glide = (point, who, verb, tone) => {
    const u = ui();
    const c = u.cursor;
    clearTimeout(u.timer);
    paint(u, tone || who.color || "#6d4fd8");
    c.querySelector("b").textContent = clean(who.name || "Agent", 24);
    c.querySelector("em").textContent = verb ? `· ${verb}` : "";
    // The tip of the arrow sits at (3, 2) in the 18px box.
    const to = `translate(${point.x - 3}px, ${point.y - 2}px)`;
    if (!u.pos || !c.classList.contains("on")) {
      const from = u.pos || { x: point.x + 70, y: point.y - 46 };
      c.style.transition = "none";
      c.style.transform = `translate(${from.x - 3}px, ${from.y - 2}px)`;
      void c.offsetWidth;
      c.style.transition = "";
    }
    c.classList.add("on");
    c.style.transform = to;
    u.pos = point;
  };

  const box = (u, cls, el) => {
    const r = el.getBoundingClientRect();
    const span = document.createElement("span");
    span.className = cls;
    span.style.cssText = `left:${r.left - 2}px;top:${r.top - 2}px;width:${r.width + 4}px;height:${r.height + 4}px`;
    u.root.appendChild(span);
    return span;
  };

  const clearHalo = () => {
    const u = globalThis.__lotusAgentUi;
    if (u && u.halo) {
      u.halo.remove();
      u.halo = null;
    }
  };

  const rest = (delay = REST_MS) => {
    const u = globalThis.__lotusAgentUi;
    if (!u) return;
    clearHalo();
    clearTimeout(u.timer);
    u.timer = setTimeout(() => u.cursor.classList.remove("on"), delay);
  };

  const verbFor = (kind, el, action) => {
    const name = el ? elementName(el) : "";
    switch (kind) {
      case "click": return name ? `clicking ${name}` : "clicking";
      case "type": return "typing";
      case "fill_form": return "filling the form";
      case "select_option": return "choosing";
      case "press_key": return "pressing a key";
      case "hover": return "hovering";
      case "scroll": return `scrolling ${ARROWS[action && action.direction] || "↓"}`;
      default: return "";
    }
  };

  const ARROWS = { up: "↑", down: "↓", left: "←", right: "→" };

  const refsOf = (action) =>
    action.type === "fill_form" ? (Array.isArray(action.fields) ? action.fields.map((f) => f && f.ref) : []) : action.ref ? [action.ref] : [];

  const resolveAll = (action) => {
    if (action.type === "hover" && !action.ref) {
      const el = byText(action.text);
      return el ? { els: [el] } : { error: `No visible element shows "${String(action.text || "").trim()}". Take a new snapshot and use its exact text or a ref.` };
    }
    const els = [];
    for (const ref of refsOf(action)) {
      const found = globalThis.__lotusInspect.resolveRef(ref);
      if (found.error) return { error: found.error };
      els.push(found.el);
    }
    return { els };
  };

  /**
   * The element that shows `text`, for a hover on a menu title without a ref (a <span> that opens
   * its menu on mouseenter). The parent of the first visible text node that holds the text, so the
   * smallest element: "Products" names the menu title, not the whole nav. A text that is the whole
   * node wins over one inside a longer sentence.
   */
  const byText = (text) => {
    const want = fold(text);
    if (!want || !document.body) return null;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let partial = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const have = fold(node.nodeValue);
      if (!have.includes(want)) continue;
      const el = node.parentElement;
      if (!el || el.closest("lotus-agent-cursor") || !globalThis.__lotusInspect.isShown(el)) continue;
      if (have === want || have.startsWith(`${want} `)) return el;
      if (!partial) partial = el;
    }
    return partial;
  };

  const prepare = (requestId, action, who) => {
    const base = { id: `agent-prepare-${requestId}`, action: "action-result", requestId, prepared: true, ok: false };
    const kind = action && action.type;
    const { els, error } = resolveAll(action || {});
    if (error) return { ...base, error };
    let sensitive = null;
    let what = "";
    if (kind === "click") {
      const step = fileStep(els[0]);
      if (step) [sensitive, what] = ["file", step];
    } else if (kind === "type" || kind === "fill_form" || kind === "select_option") {
      for (const el of els) {
        const found = sensitiveField(el);
        if (!found) continue;
        sensitive = found;
        what = found === "file" ? "upload a file" : `${kind === "select_option" ? "choose in" : "type in"} the “${fieldName(el) || "secret"}” field`;
        break;
      }
    }
    if (kind === "scroll") {
      glide(middle(), who || {}, verbFor(kind, null, action), null);
      return { ...base, ok: true, sensitive: null, what: "" };
    }
    const el = els[0] || (kind === "press_key" ? document.activeElement : null);
    if (el && el !== document.body && el !== document.documentElement) {
      // A scroll to an element shows the scroll itself, so it does not jump there first.
      if (kind !== "scroll" && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "nearest" });
      glide(pointOn(el, kind), who || {}, sensitive ? "waiting for you" : verbFor(kind, el, action), sensitive ? SENSITIVE_TONE : null);
      if (sensitive) {
        const u = ui();
        clearHalo();
        u.halo = box(u, "halo", el);
      }
    }
    return { ...base, ok: true, sensitive, what };
  };

  const perform = (requestId, action, who, budgetMs) => {
    const answerBy = performance.now() + (Number(budgetMs) > 0 ? Number(budgetMs) : Infinity) - REPLY_RESERVE_MS;
    const kind = action && action.type;
    if (kind === "scroll") return scroll(requestId, action, who);
    if (kind === "hover") return hover(requestId, action, who);
    const { els } = resolveAll(action || {});
    const el = (els && els[0]) || null;
    const point = el ? pointOn(el, kind) : null;
    clearHalo();
    if (el && point) glide(point, who || {}, verbFor(kind, el), null);
    const before = location.href;
    const leaving = watchLeaving();
    const result = globalThis.__lotusInspect.performAction(requestId, action);
    if (!result.ok || !mayMove(kind, action)) leaving.stop();
    const u = globalThis.__lotusAgentUi;
    if (result.ok && u && el && el.isConnected) {
      if (kind === "click" && point) {
        const ring = document.createElement("span");
        ring.className = "ripple";
        ring.style.cssText = `left:${point.x}px;top:${point.y}px`;
        u.root.appendChild(ring);
        setTimeout(() => ring.remove(), 700);
      } else if (kind === "type" || kind === "fill_form" || kind === "select_option") {
        for (const field of els) {
          if (!field.isConnected) continue;
          const fill = box(u, "fill", field);
          setTimeout(() => fill.remove(), 1500);
        }
      }
    }
    rest();
    if (!result.ok || !mayMove(kind, action)) return result;
    return afterMove(requestId, result, before, leaving, answerBy);
  };

  /** A click, a key, a pick or a submit can start a new page: the reply waits a moment to see. */
  const mayMove = (kind, action) =>
    kind === "click" || kind === "press_key" || kind === "select_option" || (kind === "type" && Boolean(action.submit));

  /** Seen 2026-12-02: a click on a link replied with the old page's snapshot, so the agent said
   *  "the link did not navigate" and opened the address by hand. The snapshot is taken after the
   *  page had a moment to move, and a page that is leaving says so instead of describing itself. */
  const afterMove = async (requestId, result, before, leaving, answerBy = Infinity) => {
    await settle(MOVE_SETTLE_MS);
    const rest = { ...result };
    delete rest.snapshot; // taken before the page could move
    if (leaving.now) {
      leaving.stop();
      return { ...rest, navigated: true, note: "The page started loading another address. Take a new snapshot before the next step." };
    }
    // Seen 2026-12-02 on YouTube: after a search the address had changed but the results were not
    // drawn yet, so the snapshot showed the old page. Wait until the DOM stops changing.
    // A live page always answers: past the budget the snapshot goes back as "still changing", so
    // only a page that does not answer at all times out.
    const quiet = await waitQuiet(QUIET_MS, Math.max(0, Math.min(QUIET_CAP_MS, answerBy - performance.now())));
    leaving.stop();
    if (leaving.now) {
      return { ...rest, navigated: true, note: "The page started loading another address. Take a new snapshot before the next step." };
    }
    const moved = location.href !== before;
    const notes = [];
    if (moved) notes.push(`The page moved to ${location.href}.`);
    if (!quiet) notes.push("The page is still changing; the snapshot may miss what comes next.");
    return {
      ...rest,
      ...(moved ? { navigated: true } : {}),
      ...(notes.length ? { note: notes.join(" ") } : {}),
      snapshot: globalThis.__lotusInspect.buildSnapshot(requestId),
    };
  };

  /** Notes whether the document starts to unload while the action runs. */
  const watchLeaving = () => {
    const state = { now: false, stop: () => {} };
    const mark = () => { state.now = true; };
    addEventListener("beforeunload", mark);
    addEventListener("pagehide", mark);
    state.stop = () => {
      removeEventListener("beforeunload", mark);
      removeEventListener("pagehide", mark);
    };
    return state;
  };

  // ── Scroll and hover ─────────────────────────────────────────────────────
  const middle = () => ({ x: Math.round(innerWidth * 0.62), y: Math.round(innerHeight * 0.45) });
  const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const actionResult = (requestId, fields) => ({
    id: `agent-action-${requestId}`,
    action: "action-result",
    requestId,
    ok: false,
    ...fields,
  });
  const withSnapshot = (requestId, result) => ({ ...result, snapshot: globalThis.__lotusInspect.buildSnapshot(requestId) });

  /** What scrolls at a point: the nearest scrollable box (a single-page app's main column), else the page. */
  const scrollerAt = (x, y, across) => {
    let el = typeof document.elementFromPoint === "function" ? document.elementFromPoint(x, y) : null;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = getComputedStyle(el);
      const overflow = across ? style.overflowX : style.overflowY;
      const room = across ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
      if (/(auto|scroll|overlay)/.test(overflow) && room > 1) return el;
      el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  };

  const scroll = async (requestId, action, who) => {
    const found = action.ref ? globalThis.__lotusInspect.resolveRef(action.ref) : null;
    if (found && found.error) return actionResult(requestId, { error: found.error });
    const dir = ARROWS[action.direction] ? action.direction : "down";
    const across = dir === "left" || dir === "right";
    let box;
    if (found) {
      const start = pointOn(found.el, "scroll");
      box = scrollerAt(start.x, start.y, false);
      const before = box.scrollTop;
      found.el.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
      await settle(520);
      const point = pointOn(found.el, "scroll");
      glide(point, who || {}, "here", null);
      rest();
      return withSnapshot(requestId, actionResult(requestId, { ok: true, note: box.scrollTop === before ? "The element was already in view." : "Scrolled the element into view." }));
    }
    const at = middle();
    box = scrollerAt(at.x, at.y, across);
    const page = box === document.scrollingElement || box === document.documentElement;
    const view = across ? (page ? innerWidth : box.clientWidth) : page ? innerHeight : box.clientHeight;
    const amount = Math.max(40, Math.min(20000, Number(action.amount) || Math.round(view * 0.8)));
    const sign = dir === "up" || dir === "left" ? -1 : 1;
    const before = across ? box.scrollLeft : box.scrollTop;
    glide(at, who || {}, verbFor("scroll", null, action), null);
    box.scrollBy({ left: across ? sign * amount : 0, top: across ? 0 : sign * amount, behavior: "smooth" });
    await settle(520);
    const after = across ? box.scrollLeft : box.scrollTop;
    const max = across ? box.scrollWidth - box.clientWidth : box.scrollHeight - box.clientHeight;
    rest();
    const moved = Math.round(Math.abs(after - before));
    const note = moved === 0
      ? `Did not move: already at the ${sign < 0 ? (across ? "left edge" : "top") : across ? "right edge" : "bottom"}.`
      : `Scrolled ${moved}px ${dir}.${(sign > 0 ? after >= max - 1 : after <= 0) ? ` Now at the ${sign < 0 ? (across ? "left edge" : "top") : across ? "right edge" : "bottom"}.` : ""}`;
    return withSnapshot(requestId, actionResult(requestId, { ok: true, note }));
  };

  /** Rests the cursor on an element and sends the pointer events a mouse would. A menu opened only
   *  by CSS :hover cannot be reached from a script; the note says so. */
  const hover = async (requestId, action, who) => {
    const found = resolveAll(action || {});
    if (found.error) return actionResult(requestId, { error: found.error });
    const el = found.els[0];
    const point = pointOn(el, "hover");
    glide(point, who || {}, verbFor("hover", el, action), null);
    const init = { bubbles: true, cancelable: true, composed: true, clientX: point.x, clientY: point.y };
    const Pointer = typeof PointerEvent === "function" ? PointerEvent : MouseEvent;
    el.dispatchEvent(new Pointer("pointerover", init));
    el.dispatchEvent(new Pointer("pointerenter", { ...init, bubbles: false }));
    el.dispatchEvent(new MouseEvent("mouseover", init));
    el.dispatchEvent(new MouseEvent("mouseenter", { ...init, bubbles: false }));
    el.dispatchEvent(new Pointer("pointermove", init));
    el.dispatchEvent(new MouseEvent("mousemove", init));
    await settle(260);
    // The cursor stays a while: what it opened is what the agent looks at next.
    rest(6000);
    return withSnapshot(
      requestId,
      actionResult(requestId, { ok: true, note: "Hovered. A menu that opens only by CSS :hover will not open; click it instead." }),
    );
  };

  // ── Waiting ──────────────────────────────────────────────────────────────
  const fold = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();

  /** Marks the first text node that holds `text`, for a moment. */
  const markText = (text) => {
    const want = fold(text);
    if (!want || !document.body) return;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = fold(node.nodeValue).indexOf(want);
      if (at < 0) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const u = ui();
      const span = document.createElement("span");
      span.className = "found";
      span.style.cssText = `left:${r.left - 3}px;top:${r.top - 2}px;width:${r.width + 6}px;height:${r.height + 4}px`;
      u.root.appendChild(span);
      setTimeout(() => span.remove(), 2200);
      return;
    }
  };

  const check = (requestId, cond) => {
    const out = { action: "action-result", requestId, ok: true, ready: document.readyState, quietMs: quietMs() };
    if (cond && cond.settle) out.content = hasContent();
    if (!cond || (!cond.text && !cond.textGone)) return out;
    const body = document.body;
    const page = fold(body ? (typeof body.innerText === "string" ? body.innerText : body.textContent) : "");
    if (cond.text) {
      out.found = page.includes(fold(cond.text));
      if (out.found && cond.mark) markText(cond.text);
    }
    if (cond.textGone) out.gone = !page.includes(fold(cond.textGone));
    return out;
  };

  globalThis.__lotusAgent = { version: VERSION, send, prepare, perform, rest, check, waitQuiet, quietMs };
})();
