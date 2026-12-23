/*
 * Lotus Browser — Design Mode, part 3: numbered notes on the page. The human clicks an element,
 * writes what should change in a card beside it, or changes its look and sees it at once. Lotus
 * keeps the notes in the composer and sends them together.
 *
 * Runs after design-describe.js and design-layer.js. Everything Lotus asks goes through
 * `__lotusDesign.run(command)`; everything the page says goes out as `{ action: "design", … }`.
 */
(() => {
  const D = globalThis.__lotusDescribe;
  const layer = globalThis.__lotusLayer;
  if (!D || !layer || globalThis.__lotusDesign) return;
  const { host, root, marks, mount, h, icon } = layer;

  /** How long the card waits for its element's picture before it shows anyway. */
  const SHOT_MS = 400;
  const TYPING_MS = 150;

  const S = { picking: false, notes: [], sent: [], open: null, hover: null, editing: null, adjust: true, original: false, shooting: 0, rev: 0, numbers: {}, voice: null, synthetic: false };

  // ── Telling Lotus ────────────────────────────────────────────────────────
  const send = (message) => {
    const payload = JSON.stringify(message);
    // A page without the bridge (a file, a site its policy closes) answers by an address Lotus reads.
    const byAddress = () => {
      location.href = `lotus-browser-annotation://selected?payload=${encodeURIComponent(payload)}`;
    };
    const invoke = globalThis.__TAURI_INTERNALS__ && globalThis.__TAURI_INTERNALS__.invoke;
    if (typeof invoke !== "function") return byAddress();
    Promise.resolve(invoke("browser_preview_emit_annotation", { payload })).catch(byAddress);
  };
  const isEmpty = (n) => !n.text.trim() && !n.words && Object.keys(n.changes).length === 0;
  const pack = (n) => ({ id: n.id, url: n.url, text: n.text, changes: n.changes, words: n.words && { from: n.words.from, to: n.words.to }, els: n.els.map((e) => e.d) });
  let later = 0;
  const tell = (extra) => {
    clearTimeout(later);
    later = 0;
    send({ action: "design", rev: ++S.rev, url: location.href, picking: S.picking, open: S.open ? S.open.id : null, notes: S.notes.map(pack), ...extra });
  };
  const tellSoon = () => {
    if (!later) later = setTimeout(tell, TYPING_MS);
  };
  const flush = () => later && tell();

  // ── Elements ─────────────────────────────────────────────────────────────
  const here = (url) => url.split("#")[0] === location.href.split("#")[0];
  /** The note's elements on the page now. A redraw replaces nodes: the selector finds the new one. */
  const live = (n) => {
    if (!here(n.url)) return [];
    for (const e of n.els) {
      if (e.node && e.node.isConnected) continue;
      e.node = null;
      try {
        e.node = document.querySelector(e.d.selector);
      } catch {
        // An old or odd selector: the note stays, without a pin.
      }
      if (e.node && !S.original && !S.sent.includes(n)) dress(n, e);
    }
    return n.els.filter((e) => e.node);
  };
  const ownerOf = (node) => S.notes.find((n) => n.els.some((e) => e.node === node));
  const numberOf = (n) => S.numbers[n.id] || Math.max(0, ...Object.values(S.numbers)) + S.notes.filter((m) => !S.numbers[m.id]).indexOf(n) + 1;

  // ── Trying a look ────────────────────────────────────────────────────────
  // Each element's own inline values, so a try-out can go without a trace. A value the page wrote
  // since is the page's: it stays.
  const worn = new WeakMap();
  const wear = (node, name, value) => {
    const kept = worn.get(node) || new Map();
    worn.set(node, kept);
    if (!kept.has(name)) kept.set(name, { value: node.style.getPropertyValue(name), priority: node.style.getPropertyPriority(name) });
    node.style.setProperty(name, value, "important");
    kept.get(name).ours = node.style.getPropertyValue(name);
  };
  const takeOff = (node, name) => {
    const kept = worn.get(node);
    const was = kept && kept.get(name);
    if (!was) return;
    kept.delete(name);
    if (node.style.getPropertyValue(name) !== was.ours) return;
    if (was.value) node.style.setProperty(name, was.value, was.priority);
    else node.style.removeProperty(name);
    if (!node.getAttribute("style")) node.removeAttribute("style");
  };
  const put = (node, key, change) => {
    const look = D.LOOKS[key];
    const names = key === "fill" ? [...look.css, "background-image"] : look.css;
    if (!change) return names.forEach((name) => takeOff(node, name));
    const value = look.color ? change.css || change.to : `${change.to}${look.unit}`;
    // A gradient would hide the new colour.
    if (key === "fill" && getComputedStyle(node).backgroundImage.includes("gradient")) wear(node, "background-image", "none");
    look.css.forEach((name) => wear(node, name, value));
  };
  // The page's own text nodes are kept and refilled, never replaced: React holds on to them.
  const spell = (e, words) => {
    if (!words || !D.onlyText(e.node)) return;
    const texts = Array.from(e.node.childNodes).filter((node) => node.nodeType === 3);
    if (!e.texts) e.texts = texts.map((node) => [node, node.data]);
    e.texts.forEach(([node], i) => (node.data = i === 0 ? words.to : ""));
    e.spelled = words.to;
  };
  const unspell = (e) => {
    if (!e.texts) return;
    // The page has written new words since (a hot reload): those stay.
    if (e.texts.map(([node]) => node.data).join("") === e.spelled) e.texts.forEach(([node, data]) => (node.data = data));
    e.texts = null;
  };
  const dress = (n, e) => {
    for (const [key, change] of Object.entries(n.changes)) put(e.node, key, change);
    if (e === n.els[0]) spell(e, n.words);
  };
  const undress = (n) => {
    for (const e of n.els) {
      if (!e.node) continue;
      for (const key of Object.keys(n.changes)) put(e.node, key, null);
      unspell(e);
    }
  };
  const valueOf = (n, key) => (n.changes[key] ? n.changes[key].to : n.els[0].node ? D.read(n.els[0].node, key) : null);
  const change = (n, key, to, from) => {
    const was = n.changes[key] ? n.changes[key].from : valueOf(n, key);
    const next = to === was ? null : { from: was, to, ...(from ? { name: from.name, css: from.css } : {}) };
    if (next) n.changes[key] = next;
    else delete n.changes[key];
    live(n).forEach((e) => put(e.node, key, next));
    draw();
    refresh();
    tellSoon();
  };

  // ── Notes ────────────────────────────────────────────────────────────────
  const newId = () => `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const element = (node) => ({ node, d: D.describe(node) });
  const drop = (n) => {
    undress(n);
    S.notes = S.notes.filter((m) => m !== n);
  };
  const closeNote = () => {
    const n = S.open;
    if (!n) return;
    stopVoice();
    S.open = null;
    if (isEmpty(n)) drop(n);
  };
  const close = () => {
    closeNote();
    draw();
    drawCard();
    tell();
  };
  const openOn = (node) => {
    const known = ownerOf(node);
    closeNote();
    if (known && S.notes.includes(known)) return show(known);
    const n = { id: newId(), url: location.href.slice(0, 2000), text: "", changes: {}, words: null, els: [element(node)], born: S.rev + 1 };
    S.notes.push(n);
    S.open = n;
    // Its picture first, without anything Lotus drew; then the card.
    S.hover = null;
    const shot = ++S.shooting;
    host.style.setProperty("visibility", "hidden", "important");
    const rect = node.getBoundingClientRect();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      tell({ shoot: { id: n.id, x: rect.x, y: rect.y, width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight } });
    }));
    setTimeout(() => reveal(shot), SHOT_MS);
  };
  const reveal = (shot) => {
    if (!S.shooting || (shot && shot !== S.shooting)) return;
    S.shooting = 0;
    if (!S.original) host.style.removeProperty("visibility");
    draw();
    drawCard(true);
  };
  const show = (n) => {
    S.open = n;
    draw();
    drawCard(true);
    tell();
  };
  /** The breadcrumb and the arrow keys: a note with words or changes stays, an empty one goes. */
  const walk = (node) => node && node !== document.body && node !== document.documentElement && openOn(node);
  const setPicking = (on) => {
    S.picking = on;
    if (!on) {
      S.hover = null;
      closeNote();
      drawCard();
    }
    cross(on);
    draw();
  };

  // ── Drawing ──────────────────────────────────────────────────────────────
  const outline = (node, kind, label) => {
    const b = node.getBoundingClientRect();
    const box = h("div", { className: `o ${kind}` });
    Object.assign(box.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.width}px`, height: `${b.height}px` });
    if (label) {
      const size = h("i", {}, `${Math.round(b.width)} × ${Math.round(b.height)}`);
      box.append(h("span", { className: `tag${b.y < 28 ? " in" : b.width < 170 ? " up" : ""}` }, D.nameOf(node), size));
    }
    marks.append(box);
  };
  /** Where the words end: a heading's box can be much wider than what a person sees. */
  const rightOf = (node, b) => {
    if (!D.onlyText(node) || D.hexOf(getComputedStyle(node).backgroundColor)) return b.right;
    const range = document.createRange();
    range.selectNodeContents(node);
    const ink = range.getBoundingClientRect ? range.getBoundingClientRect() : b;
    return ink.width ? Math.min(b.right, ink.right + 12) : b.right;
  };
  const pin = (n, number, waiting) => {
    for (const e of live(n)) {
      const b = e.node.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      const at = h("button", { type: "button", className: `pin${waiting ? " wait" : ""}`, onclick: () => !waiting && S.picking && S.open !== n && (closeNote(), show(n)) }, String(number));
      at.setAttribute("aria-label", `Note ${number}`);
      if (n === S.open) at.dataset.on = "";
      Object.assign(at.style, { left: `${Math.max(2, Math.min(rightOf(e.node, b) - 11, innerWidth - 28))}px`, top: `${b.y - 11}px` });
      marks.append(at);
    }
  };
  let drawn = "";
  const draw = () => {
    if (S.original || S.shooting) return;
    if (S.picking || S.notes.length || S.sent.length) mount();
    const open = S.open ? live(S.open) : [];
    marks.replaceChildren();
    if (S.hover && S.hover.isConnected && !open.some((e) => e.node === S.hover)) outline(S.hover, "hov", true);
    open.forEach((e, i) => outline(e.node, i ? "more" : "", i === 0));
    S.sent.forEach((n) => pin(n, n.number, true));
    S.notes.forEach((n) => pin(n, numberOf(n), false));
    drawn = places();
  };
  /** Where everything drawn stands, to redraw only when the page moved under it. */
  const places = () =>
    [...S.notes, ...S.sent].flatMap((n) => live(n).map((e) => e.node)).concat(S.hover || [])
      .map((node) => {
        const b = node.getBoundingClientRect();
        return `${b.x | 0},${b.y | 0},${b.width | 0},${b.height | 0}`;
      })
      .join(";");
  const follow = () => {
    if (S.original || S.shooting || (!S.notes.length && !S.sent.length && !S.hover)) return;
    if (places() === drawn) return;
    draw();
    place();
  };

  // ── The card ─────────────────────────────────────────────────────────────
  let card = null;
  const place = () => {
    const first = card && S.open && live(S.open)[0];
    if (!first || card.moved) return;
    const b = first.node.getBoundingClientRect();
    const [w, tall, gap] = [card.offsetWidth, card.offsetHeight, 12];
    // Below, then above: neighbours in a row stay free for Shift-click. Beside it only when neither fits.
    let [x, y] = [b.x, b.bottom + gap];
    if (y + tall > innerHeight - 8) {
      if (b.y - gap - 14 - tall > 8) y = b.y - gap - 14 - tall;
      else [x, y] = [b.right + gap + 6 + w < innerWidth - 8 ? b.right + gap + 6 : b.x - gap - w, b.y];
    }
    card.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
    card.style.top = `${Math.max(8, Math.min(y, innerHeight - tall - 8))}px`;
  };
  const LABEL = { paddingX: "Padding X", paddingY: "Padding Y", gap: "Gap", radius: "Radius", size: "Text size", weight: "Weight", ink: "Text", fill: "Fill" };
  const drag = (handle, start) =>
    handle.addEventListener("pointerdown", (event) => {
      if (event.target.closest("button") || event.button > 0) return;
      event.preventDefault();
      const move = start(event);
      if (handle.setPointerCapture) handle.setPointerCapture(event.pointerId);
      const stop = () => ["pointermove", "pointerup", "pointercancel"].forEach((type, i) => handle.removeEventListener(type, i ? stop : move));
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", stop);
      handle.addEventListener("pointercancel", stop);
    });
  const controls = (n) => {
    const node = n.els[0].node;
    const colours = D.swatches();
    const number = (key, letter) => {
      const set = (value) => Number.isFinite(value) && change(n, key, Math.max(0, Math.min(200, Math.round(value))));
      const input = h("input", {
        value: String(valueOf(n, key)),
        inputMode: "numeric",
        "aria-label": LABEL[key],
        "data-key": key,
        oninput: () => input.value.trim() !== "" && set(Number(input.value)),
        onblur: () => (input.value = String(valueOf(n, key))),
        onkeydown: (event) => {
          const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
          if (!step) return;
          event.preventDefault();
          set(valueOf(n, key) + step * (event.shiftKey ? 10 : 1));
          input.value = String(valueOf(n, key));
        },
      });
      const label = h("label", { title: "Drag to change" }, letter);
      drag(label, (event) => {
        const [x, from] = [event.clientX, valueOf(n, key)];
        return (move) => set(from + (move.clientX - x) / 3);
      });
      return h("div", { className: "n" }, label, input);
    };
    const colour = (key) => {
      const pick = h("input", { type: "color", title: "Other colour", "aria-label": `Other ${LABEL[key]} colour`, value: valueOf(n, key) || "#ffffff", oninput: () => change(n, key, pick.value) });
      const buttons = colours.map((swatch) => {
        const button = h("button", { type: "button", title: swatch.name, "aria-label": swatch.name, "data-hex": swatch.hex, "data-key": key, onclick: () => change(n, key, swatch.hex, swatch) });
        button.style.background = swatch.hex;
        return button;
      });
      return h("div", { className: "sw" }, ...buttons, pick);
    };
    const weights = () =>
      h("div", { className: "seg" }, ...[[400, "Regular"], [500, "Medium"], [700, "Bold"]].map(([weight, name]) => h("button", { type: "button", "data-weight": weight, onclick: () => change(n, "weight", weight) }, name)));
    const row = (name, keys, control) => h("div", { className: "r", "data-keys": keys }, h("span", {}, name), control);
    const text = D.onlyText(node);
    return h(
      "div",
      { className: "adj" },
      row("Padding", "paddingX paddingY", h("div", { className: "two" }, number("paddingX", "X"), number("paddingY", "Y"))),
      /flex|grid/.test(getComputedStyle(node).display) ? row("Gap", "gap", number("gap", "↔")) : null,
      row("Radius", "radius", number("radius", "R")),
      ...(text ? [row("Text size", "size", number("size", "A")), row("Weight", "weight", weights()), row("Text", "ink", colour("ink"))] : []),
      row("Fill", "fill", colour("fill")),
      h("button", { type: "button", className: "undo", onclick: () => (undress(n), (n.changes = {}), (n.words = null), draw(), refresh(), tell()) }, "Undo changes"),
    );
  };
  /** What the open card shows of its note, without rebuilding it: a field in use keeps its caret. */
  const refresh = () => {
    const n = S.open;
    if (!card || !n) return;
    const all = (selector) => Array.from(card.querySelectorAll(selector));
    for (const row of all(".r")) row.classList.toggle("ch", row.dataset.keys.split(" ").some((key) => n.changes[key]));
    for (const input of all("input[data-key]")) if (input !== root.activeElement) input.value = String(valueOf(n, input.dataset.key));
    for (const button of all("[data-weight]")) button.setAttribute("aria-pressed", String(valueOf(n, "weight") === Number(button.dataset.weight)));
    for (const button of all("button[data-hex]")) button.setAttribute("aria-pressed", String(valueOf(n, button.dataset.key) === button.dataset.hex));
    for (const undo of all(".undo")) undo.hidden = !n.words && Object.keys(n.changes).length === 0;
    place();
  };
  const drawCard = (fresh) => {
    const moved = !fresh && card && card.moved ? [card.style.left, card.style.top] : null;
    if (card) card.remove();
    card = null;
    const n = S.open;
    const node = n && live(n)[0] && n.els[0].node;
    if (!node || S.shooting) return;
    const chain = [];
    for (let at = node; at && at !== document.body && at !== document.documentElement; at = at.parentElement) chain.unshift(at);
    const area = h("textarea", { rows: 2, value: n.text, placeholder: "What should change here?", maxLength: 4000, "aria-label": "Note" });
    area.addEventListener("input", () => {
      stopVoice();
      n.text = area.value;
      tellSoon();
    });
    area.addEventListener("blur", flush);
    area.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        close();
        if (event.metaKey || event.ctrlKey) tell({ send: true });
      } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !area.value && isEmpty(n)) {
        event.preventDefault();
        walk(event.key === "ArrowUp" ? node.parentElement : node.firstElementChild);
      }
    });
    const grip = h(
      "div",
      { className: "path" },
      h("div", { className: "cr" }, ...chain.slice(-3).map((at) => h("button", { type: "button", title: D.nameOf(at), onclick: () => at !== node && walk(at) }, D.nameOf(at)))),
      n.els.length > 1 ? h("span", {}, `+${n.els.length - 1}`) : null,
      h("button", { type: "button", className: "x", "aria-label": "Close", onclick: close }, icon("x")),
    );
    const box = (card = h(
      "div",
      { className: `card${fresh ? " new" : ""}`, role: "dialog", "aria-label": `Note ${numberOf(n)}` },
      grip,
      area,
      h(
        "div",
        { className: "act" },
        h("button", { type: "button", className: "ic", title: "Change the look", "aria-label": "Change the look", "aria-pressed": String(S.adjust), onclick: () => ((S.adjust = !S.adjust), drawCard()) }, icon("adjust")),
        h("button", { type: "button", className: "ic mic", title: "Dictate", "aria-label": "Dictate", "aria-pressed": "false", onclick: () => send({ action: "dictate", id: n.id, on: !S.voice }) }, icon("mic")),
        h("i", { className: "say", role: "status" }),
        h("button", { type: "button", className: "done", onclick: close }, "Done"),
      ),
      S.adjust ? controls(n) : null,
    ));
    drag(grip, (event) => {
      box.moved = true;
      const [dx, dy] = [box.offsetLeft - event.clientX, box.offsetTop - event.clientY];
      return (move) => {
        box.style.left = `${Math.max(8 - box.offsetWidth / 2, Math.min(dx + move.clientX, innerWidth - box.offsetWidth / 2))}px`;
        box.style.top = `${Math.max(8, Math.min(dy + move.clientY, innerHeight - 40))}px`;
      };
    });
    root.append(card);
    if (moved) {
      card.moved = true;
      [card.style.left, card.style.top] = moved;
    }
    refresh();
    if (fresh && !S.editing) {
      area.focus({ preventScroll: true });
      area.setSelectionRange(area.value.length, area.value.length);
    }
  };

  // ── Dictation: Lotus listens, the words land in the note ─────────────────
  const stopVoice = () => {
    if (!S.voice) return;
    S.voice = null;
    send({ action: "dictate", id: null, on: false });
  };
  const hear = ({ id, state, text = "", why = "" }) => {
    const n = S.open;
    if (!n || n.id !== id || !card) return;
    const area = card.querySelector("textarea");
    if (state === "on" && !S.voice) S.voice = { base: n.text };
    const base = S.voice ? S.voice.base : n.text;
    if (S.voice && (text || state === "off")) {
      n.text = area.value = text ? `${base}${base && !/\s$/.test(base) ? " " : ""}${text}`.slice(0, 4000) : base;
      tellSoon();
    }
    if (state === "off") S.voice = null;
    card.querySelector(".mic").setAttribute("aria-pressed", String(state !== "off"));
    card.querySelector(".say").textContent = why || { on: "Listening…", busy: "Writing…" }[state] || "";
  };

  // ── Pointing at the page ─────────────────────────────────────────────────
  const crosshair = (() => {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync("html *:not([contenteditable]){cursor:crosshair!important}iframe{pointer-events:none!important}");
      return sheet;
    } catch {
      return null;
    }
  })();
  const cross = (on) => {
    if (!crosshair || !document.adoptedStyleSheets) return;
    const rest = Array.from(document.adoptedStyleSheets).filter((sheet) => sheet !== crosshair);
    document.adoptedStyleSheets = on ? [...rest, crosshair] : rest;
  };
  const pointed = (event) => {
    let node = event.composedPath()[0] || event.target;
    if (node && node.nodeType === 3) node = node.parentElement;
    if (!node || node.nodeType !== 1 || node === document.documentElement || node === document.body) return null;
    return node.ownerSVGElement || node;
  };
  const taking = (event) => S.picking && event.target !== host && (event.isTrusted || S.synthetic);
  const block = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const editWords = (node) => {
    const n = S.open;
    const e = n && n.els.find((it) => it.node === node);
    if (!e || e !== n.els[0] || !D.onlyText(node)) return;
    const from = n.words ? n.words.from : node.textContent;
    unspell(e);
    const kept = Array.from(node.childNodes).map((child) => [child, child.data]);
    if (n.words) node.textContent = n.words.to;
    const was = node.getAttribute("contenteditable");
    S.editing = node;
    node.setAttribute("contenteditable", "true");
    node.focus();
    getSelection().selectAllChildren(node);
    node.addEventListener(
      "blur",
      () => {
        const to = S.cancelled ? from : D.clean(node.textContent, 500);
        S.editing = S.cancelled = null;
        if (was === null) node.removeAttribute("contenteditable");
        else node.setAttribute("contenteditable", was);
        node.replaceChildren(...kept.map(([child]) => child));
        kept.forEach(([child, data]) => (child.data = data));
        n.words = to && to !== D.clean(from, 500) ? { from: D.clean(from, 500), to } : null;
        spell(e, n.words);
        // The note was closed as an empty one while its words were being written.
        if (n.words && !S.notes.includes(n)) S.notes.push(n);
        draw();
        refresh();
        tell();
      },
      { once: true },
    );
  };
  const onPointer = (event) => {
    if (!taking(event)) return;
    if (S.editing) {
      // A press elsewhere ends the text edit; the click that follows picks as usual.
      if (event.composedPath().includes(S.editing)) return event.stopImmediatePropagation();
      if (event.type === "pointerdown") S.editing.blur();
      if (S.editing || event.type === "pointerdown") return block(event);
    }
    if (event.button > 0) return;
    block(event);
    const node = pointed(event);
    if (!node) return;
    if (event.type === "dblclick") return editWords(node);
    if (event.type !== "click") return;
    const n = S.open;
    if (n && n.els[0].node === node) return;
    if (event.shiftKey && n) {
      if (ownerOf(node)) return;
      const e = element(node);
      n.els.push(e);
      for (const [key, it] of Object.entries(n.changes)) put(node, key, it);
      draw();
      drawCard();
      return tell();
    }
    openOn(node);
  };
  const onMove = (event) => {
    const node = taking(event) && !S.editing ? pointed(event) : null;
    if (node === S.hover) return;
    S.hover = node;
    draw();
  };
  const onKey = (event) => {
    if (!event.isTrusted && !S.synthetic) return;
    if (S.editing) {
      if (event.key === "Escape") S.cancelled = true;
      if ((event.key === "Enter" && !event.isComposing) || event.key === "Escape") {
        event.preventDefault();
        S.editing.blur();
      }
      return event.stopImmediatePropagation();
    }
    if (!S.picking) return;
    const toggle = event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c";
    if (event.key !== "Escape" && !toggle) return;
    block(event);
    if (S.open && !toggle) return close();
    // Said while still picking: Lotus takes nothing from a page once picking is off.
    closeNote();
    S.picking = false;
    tell();
    setPicking(false);
  };
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick"]) addEventListener(type, onPointer, true);
  addEventListener("pointermove", onMove, true);
  document.addEventListener("pointerleave", () => S.hover && ((S.hover = null), draw()));
  addEventListener("keydown", onKey, true);
  // A focus trap (a modal's) must not pull the caret out of the card.
  addEventListener("focusout", (event) => event.relatedTarget === host && event.stopImmediatePropagation(), true);
  addEventListener("scroll", follow, { capture: true, passive: true });
  addEventListener("resize", follow);
  addEventListener("blur", flush);
  setInterval(follow, 300);

  // ── After the notes were sent ────────────────────────────────────────────
  // The try-out stays while the agent works, and goes when the page's own look changes (a hot
  // reload) or Lotus says the work is over. Otherwise it would hide what the agent wrote.
  const settle = () => {
    S.sent.forEach(undress);
    S.sent = [];
    watcher.disconnect();
    draw();
  };
  const watcher = new MutationObserver(settle);
  const wait = (gone) => {
    gone.forEach((n) => (n.number = numberOf(n)));
    S.sent.push(...gone);
    if (document.head) watcher.observe(document.head, { childList: true, subtree: true, characterData: true });
  };

  const COMMANDS = {
    start({ picking, notes = [], numbers = {}, theme = {}, synthetic = false }) {
      S.synthetic = synthetic;
      S.numbers = numbers;
      for (const [name, value] of Object.entries(theme)) host.style.setProperty(`--${name}`, value);
      for (const saved of notes) {
        if (S.notes.some((n) => n.id === saved.id)) continue;
        const n = { ...saved, changes: { ...saved.changes }, els: saved.els.map((d) => ({ node: null, d })), born: 0 };
        S.notes.push(n);
        live(n);
      }
      setPicking(Boolean(picking));
    },
    /** The notes Lotus still holds; one the page has and Lotus does not was sent. */
    keep({ numbers = {}, seen = 0 }) {
      const gone = S.notes.filter((n) => !numbers[n.id] && n.born <= seen);
      if (gone.length) {
        if (gone.includes(S.open)) {
          stopVoice();
          S.open = null;
        }
        wait(gone);
        S.notes = S.notes.filter((n) => !gone.includes(n));
        drawCard();
      }
      S.numbers = numbers;
      draw();
    },
    remove({ ids = [] }) {
      for (const n of S.notes.filter((it) => ids.includes(it.id))) {
        if (n === S.open) S.open = null;
        drop(n);
      }
      draw();
      drawCard();
    },
    open({ id }) {
      const n = S.notes.find((it) => it.id === id);
      if (!n) return;
      if (S.open !== n) closeNote();
      const first = live(n)[0];
      if (first) first.node.scrollIntoView({ block: "center" });
      show(n);
    },
    /** `all`: the sent notes' try-outs too, for a picture of the page as the code draws it. */
    original({ on, all = false }) {
      if (S.original === Boolean(on)) return;
      S.original = Boolean(on);
      if (on) {
        S.notes.forEach(undress);
        if (all) S.sent.forEach(undress);
        host.style.setProperty("visibility", "hidden", "important");
        return;
      }
      [...S.notes, ...(all ? S.sent : [])].forEach((n) => live(n).forEach((e) => dress(n, e)));
      host.style.removeProperty("visibility");
      draw();
    },
    shot: ({ id }) => S.open && S.open.id === id && reveal(),
    voice: hear,
    settle,
  };
  globalThis.__lotusDesign = {
    run(command) {
      const act = COMMANDS[command && command.do];
      if (act) act(command);
    },
  };
})();
