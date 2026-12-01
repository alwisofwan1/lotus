// The agent's hand in a Chat or Code browser (audit step 7b). Runs after canvas-inspect.js, which
// owns refs and the actions themselves; this file adds what the human sees and the safety check:
//
//   prepare(requestId, action, who): finds the element, glides a named cursor to it, and says
//     whether it is a password, payment or file step (those always ask the human first).
//   perform(requestId, action, who): runs the action, leaves a short trace, rests the cursor.
//   send(payload): the reply, through a hidden frame, so it never cancels a navigation the action
//     itself started (a click on a link). A page whose CSP refuses the frame falls back to a
//     top-level navigation, which the app cancels too.
//
// The cursor is drawn in a closed shadow root on <html>, outside <body>, so the agent's own page
// snapshot never sees it, and it never takes a click (pointer-events: none).
(() => {
  const VERSION = 1;
  if (globalThis.__lotusAgent && globalThis.__lotusAgent.version === VERSION) return;

  const SCHEME = "codechat-browser-annotation://selected?payload=";
  const SENSITIVE_TONE = "#b45309";
  const REST_MS = 2200;

  const send = (payload) => {
    const url = SCHEME + encodeURIComponent(JSON.stringify(payload));
    try {
      const frame = document.createElement("iframe");
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "display:none!important";
      const onViolation = (event) => {
        if (String(event.blockedURI || "").startsWith("codechat-browser-annotation")) location.href = url;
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
    host.setAttribute("aria-hidden", "true");
    host.style.cssText =
      "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;display:block";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>${CSS}</style><div class="c"><svg viewBox="0 0 24 24"><path d="M4 2.5l15 8.2-6.3 1.6-3.1 6.2z"/></svg><span class="name"><b></b><em></em></span></div>`;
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

  const verbFor = (kind, el) => {
    const name = el ? elementName(el) : "";
    switch (kind) {
      case "click": return name ? `clicking ${name}` : "clicking";
      case "type": return "typing";
      case "fill_form": return "filling the form";
      case "select_option": return "choosing";
      case "press_key": return "pressing a key";
      default: return "";
    }
  };

  const refsOf = (action) =>
    action.type === "fill_form" ? (Array.isArray(action.fields) ? action.fields.map((f) => f && f.ref) : []) : action.ref ? [action.ref] : [];

  const resolveAll = (action) => {
    const els = [];
    for (const ref of refsOf(action)) {
      const found = globalThis.__lotusInspect.resolveRef(ref);
      if (found.error) return { error: found.error };
      els.push(found.el);
    }
    return { els };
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
    const el = els[0] || (kind === "press_key" ? document.activeElement : null);
    if (el && el !== document.body && el !== document.documentElement) {
      if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "nearest" });
      glide(pointOn(el, kind), who || {}, sensitive ? "waiting for you" : verbFor(kind, el), sensitive ? SENSITIVE_TONE : null);
      if (sensitive) {
        const u = ui();
        clearHalo();
        u.halo = box(u, "halo", el);
      }
    }
    return { ...base, ok: true, sensitive, what };
  };

  const perform = (requestId, action, who) => {
    const kind = action && action.type;
    const { els } = resolveAll(action || {});
    const el = (els && els[0]) || null;
    const point = el ? pointOn(el, kind) : null;
    clearHalo();
    if (el && point) glide(point, who || {}, verbFor(kind, el), null);
    const result = globalThis.__lotusInspect.performAction(requestId, action);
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
    return result;
  };

  globalThis.__lotusAgent = { version: VERSION, send, prepare, perform, rest };
})();
