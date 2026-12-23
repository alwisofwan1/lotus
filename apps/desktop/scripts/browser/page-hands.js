/*
 * Lotus Browser — the agent's hands in a page: what it can see through (open shadow roots and
 * same-origin frames), whether an element can really be clicked, and clicks, typing and keys that a
 * page takes like a person's.
 *
 * Runs before canvas-inspect.js, which owns refs and snapshots. No import/export, everything hangs
 * off `globalThis.__lotusHands`, so the same file runs in the page and under jsdom.
 *
 * Measured in a real WKWebView, 2026-12-23: `el.click()` alone does not open a Radix menu, the full
 * pointer + mouse sequence does; `execCommand("insertText")` gives React inputs and ProseMirror
 * trusted beforeinput/input events, which a written `textContent` does not.
 */
(() => {
  const clean = (value, max = 60) => String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);

  // ── Seeing through shadow roots and frames ───────────────────────────────
  /** The document of a frame this page may read (same origin), once it has a body. */
  const frameDocument = (el) => {
    if (!el || !/^i?frame$/i.test(el.tagName || "")) return null;
    try {
      const doc = el.contentDocument;
      return doc && doc.body ? doc : null;
    } catch {
      return null;
    }
  };

  const frameOf = (el) => {
    try {
      return el.ownerDocument.defaultView.frameElement || null;
    } catch {
      return null;
    }
  };

  /** What an element draws as its children: a frame's page, a shadow root, a slot's content. */
  const childrenOf = (el) => {
    const doc = frameDocument(el);
    if (doc) return Array.from(doc.body.children);
    if (el.shadowRoot) return Array.from(el.shadowRoot.children);
    if (el.tagName === "SLOT" && typeof el.assignedElements === "function") {
      const assigned = el.assignedElements();
      if (assigned.length) return assigned;
    }
    return Array.from(el.children);
  };

  /** The parent an event bubbles to, out of a slot and a shadow root, within one document. */
  const parentOf = (el) => {
    if (el.assignedSlot) return el.assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode ? el.getRootNode() : null;
    return (root && root.host) || null;
  };

  const closest = (el, selector) => {
    for (let up = el; up; up = parentOf(up)) if (up.matches && up.matches(selector)) return up;
    return null;
  };

  /** The document, then every open shadow root and readable frame document in it. */
  const roots = () => {
    const found = [document];
    for (let i = 0; i < found.length; i += 1) {
      for (const el of found[i].querySelectorAll("*")) {
        if (el.shadowRoot) found.push(el.shadowRoot);
        const doc = frameDocument(el);
        if (doc && !el.__lotusOwn) found.push(doc);
      }
    }
    return found;
  };

  const queryAll = (selector) => roots().flatMap((root) => Array.from(root.querySelectorAll(selector)));

  // "Visible" means not deliberately hidden, not a positive size: layout is absent under jsdom.
  const styleOf = (el) => el.ownerDocument.defaultView?.getComputedStyle?.(el);

  const isVisible = (el) => {
    if (el.getAttribute && (el.getAttribute("type") || "").toLowerCase() === "hidden") return false;
    if (el.hasAttribute && el.hasAttribute("hidden")) return false;
    if (el.getAttribute && el.getAttribute("aria-hidden") === "true") return false;
    const style = styleOf(el);
    return !(style && (style.visibility === "hidden" || style.display === "none"));
  };

  /** Whether the element itself is drawn: not display:none and not [hidden]. */
  const isDrawn = (el) => {
    if (el.hasAttribute && el.hasAttribute("hidden")) return false;
    const style = styleOf(el);
    return !(style && style.display === "none");
  };

  /** Whether the human can see the element: it and every parent drawn, and not visibility:hidden. */
  const isShown = (el) => {
    if (!isVisible(el)) return false;
    for (let up = parentOf(el) || frameOf(el); up; up = parentOf(up) || frameOf(up)) {
      if (up.tagName !== "HTML" && !isDrawn(up)) return false;
    }
    return true;
  };

  /** innerText of an element that is drawn; of one that is not, it would be the raw source. */
  const shownText = (el) => {
    if (!el || /^(script|style|noscript|template)$/i.test(el.tagName) || !isDrawn(el)) return "";
    return String((typeof el.innerText === "string" ? el.innerText : el.textContent) || "");
  };

  /** The page's text, with what innerText leaves out: shadow roots and readable frames. */
  const pageText = () => {
    const parts = [shownText(document.body)];
    for (const root of roots().slice(1)) {
      const holder = root.host || root.defaultView?.frameElement;
      if (holder && !isShown(holder)) continue;
      parts.push(root.host ? Array.from(root.children).map(shownText).join("\n") : shownText(root.body));
    }
    return parts.filter((part) => part.trim()).join("\n");
  };

  /** The element with the keyboard, inside shadow roots and frames too. */
  const activeElement = () => {
    let el = document.activeElement;
    for (;;) {
      const inner = el && (frameDocument(el) || el.shadowRoot);
      if (!inner || !inner.activeElement || inner.activeElement === el) return el;
      el = inner.activeElement;
    }
  };

  // ── Where an element is, and whether a click reaches it ──────────────────
  const frameOffset = (frame) => {
    const r = frame.getBoundingClientRect();
    const style = styleOf(frame);
    const px = (value) => parseFloat(value) || 0;
    return { x: r.left + frame.clientLeft + px(style?.paddingLeft), y: r.top + frame.clientTop + px(style?.paddingTop) };
  };

  /** The element's box in the main page's view, whatever frame it is in. */
  const box = (el) => {
    const r = el.getBoundingClientRect();
    let [left, top] = [r.left, r.top];
    for (let frame = frameOf(el); frame; frame = frameOf(frame)) {
      const at = frameOffset(frame);
      left += at.x;
      top += at.y;
    }
    return { left, top, width: r.width, height: r.height };
  };

  /** The innermost element at a point of `doc`'s own view. */
  const hitAt = (doc, x, y) => {
    let hit = doc.elementFromPoint(x, y);
    while (hit && hit.shadowRoot && typeof hit.shadowRoot.elementFromPoint === "function") {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };

  const isInside = (hit, el) => {
    for (let up = hit; up; up = parentOf(up)) if (up === el) return true;
    return false;
  };

  /** What a click at (x, y) of the element's view would hit instead of it: null when it hits it. */
  const inTheWay = (el, x, y) => {
    const hit = hitAt(el.ownerDocument, x, y);
    if (!hit || !isInside(hit, el)) return { hit };
    const frame = frameOf(el);
    if (!frame) return null;
    const at = frameOffset(frame);
    return inTheWay(frame, x + at.x, y + at.y);
  };

  const describe = (el) => {
    const id = el.id ? ` id="${clean(el.id, 40)}"` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? ` class="${clean(el.className, 60)}"` : "";
    const text = clean(shownText(el), 40);
    return `<${el.tagName.toLowerCase()}${id}${cls}>${text ? ` “${text}”` : ""}`;
  };

  /** Middles of the element's own boxes (a link over two lines has two), then points off-centre. */
  const pointsOf = (el) => {
    const sized = (node) => Array.from(node.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    let rects = sized(el);
    // An element with no box of its own (display: contents) is where its content is.
    if (!rects.length) rects = Array.from(el.querySelectorAll("*")).slice(0, 50).flatMap(sized);
    const at = (r, fx, fy) => ({ x: r.left + r.width * fx, y: r.top + r.height * fy });
    return [
      ...rects.slice(0, 6).map((r) => at(r, 0.5, 0.5)),
      ...rects.slice(0, 1).flatMap((r) => [at(r, 0.2, 0.5), at(r, 0.8, 0.5), at(r, 0.5, 0.2), at(r, 0.5, 0.8)]),
    ];
  };

  /** The point where a click lands on the element: `{ point }`, or `{ why }` when none does. */
  const reach = (el) => {
    const middle = () => {
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    // No layout at all (jsdom): there is nothing to hit-test against.
    if (!document.documentElement.getClientRects().length) return { point: middle() };
    let first = null;
    // A styled checkbox hides the real input and shows its label; a click there reaches it too.
    for (const target of [el, ...Array.from(el.labels || [])]) {
      for (const point of pointsOf(target)) {
        const way = inTheWay(target, point.x, point.y);
        if (!way) return { point };
        first = first || way;
      }
    }
    if (!first) return { why: "it has no size on screen (hidden or collapsed)" };
    if (!first.hit) return { why: "it is outside the visible page and could not be scrolled into view" };
    if (isInside(el, first.hit)) return { why: `it does not take clicks at that place; ${describe(first.hit)} behind it does` };
    return { why: `${describe(first.hit)} covers it. Close or move that first` };
  };

  const isDisabled = (el) => {
    try {
      if (el.matches(":disabled")) return true;
    } catch {
      // jsdom versions without :disabled on some elements
    }
    return Boolean(closest(el, '[aria-disabled="true"]'));
  };

  const editable = (el) => el.isContentEditable || (el.getAttribute && /^(true|plaintext-only|)$/.test(el.getAttribute("contenteditable") ?? "no"));

  /** Why this step cannot work on the element now, or "" when it can. */
  const blocked = (el, kind) => {
    if (kind !== "click" && kind !== "type" && kind !== "select_option") return "";
    if (isDisabled(el)) return "The element is disabled. Something else on the page must be done first.";
    if (kind === "type") {
      if (el.readOnly) return "The field is read-only.";
      const input = el.tagName === "INPUT" && !/^(checkbox|radio|file|button|submit|reset|image)$/i.test(el.getAttribute("type") || "");
      if (!input && !/^(TEXTAREA|SELECT)$/.test(el.tagName) && !editable(el)) return "This element is not a text field.";
    }
    if (kind !== "click") return "";
    if (el.tagName === "SELECT") return "This is a native list, which a click cannot open here. Use lotus_browser_select_option.";
    const { why } = reach(el);
    return why ? `The click would not reach the element: ${why}.` : "";
  };

  const intoView = (el) => {
    // "instant": a page with `scroll-behavior: smooth` would still be moving when the click lands.
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  };

  // ── Click ────────────────────────────────────────────────────────────────
  // A script's click opens no new window: WebKit blocks a popup no person clicked for. So a link or
  // form that would open one (target="_blank", or a name no frame has) opens in this browser for an
  // agent, as it does for a person's click (Lotus Task #374).
  const newWindowHolder = (el) => {
    const link = closest(el, "a[href]");
    if (link) return link.hasAttribute("target") ? { node: link, attr: "target" } : null;
    const form = el.form || null;
    if (!form) return null;
    if (el.hasAttribute("formtarget")) return { node: el, attr: "formtarget" };
    return form.hasAttribute("target") ? { node: form, attr: "target" } : null;
  };

  const opensNewWindow = (target) => {
    const name = String(target || "").trim();
    if (!name || /^_(self|parent|top)$/i.test(name)) return false;
    if (/^_blank$/i.test(name)) return true;
    return !Array.from(document.querySelectorAll("iframe[name], frame[name]")).some((f) => f.getAttribute("name") === name);
  };

  const inThisPage = (el, act) => {
    const holder = newWindowHolder(el);
    const before = holder ? holder.node.getAttribute(holder.attr) : null;
    if (!holder || !opensNewWindow(before)) return act();
    holder.node.setAttribute(holder.attr, "_self");
    try {
      return act();
    } finally {
      holder.node.setAttribute(holder.attr, before);
    }
  };

  /** Focus goes to the element, or the nearest parent that takes it, as on a mouse press. */
  const focusFrom = (el) => {
    for (let up = el; up; up = parentOf(up)) {
      if (typeof up.focus !== "function") continue;
      up.focus({ preventScroll: true });
      if (up.getRootNode().activeElement === up) return;
    }
    const active = el.ownerDocument.activeElement;
    if (active && active !== el.ownerDocument.body && typeof active.blur === "function") active.blur();
  };

  /** The events of one mouse click, in a browser's order. */
  const click = (el, point) => {
    const view = el.ownerDocument.defaultView;
    const at = point || reach(el).point || { x: 0, y: 0 };
    const Mouse = view.MouseEvent;
    const Pointer = typeof view.PointerEvent === "function" ? view.PointerEvent : Mouse;
    const base = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: at.x, clientY: at.y };
    const pointer = { ...base, pointerId: 1, pointerType: "mouse", isPrimary: true };
    const send = (type, init, Kind) => el.dispatchEvent(new Kind(type, init));
    send("pointerover", pointer, Pointer);
    send("mouseover", base, Mouse);
    send("pointermove", { ...pointer, button: -1 }, Pointer);
    send("mousemove", base, Mouse);
    // A cancelled pointerdown stops the mouse events and the focus change, not the click.
    const pressed = send("pointerdown", { ...pointer, buttons: 1 }, Pointer);
    if (pressed && send("mousedown", { ...base, buttons: 1, detail: 1 }, Mouse) && el.isConnected) focusFrom(el);
    send("pointerup", pointer, Pointer);
    if (pressed) send("mouseup", { ...base, detail: 1 }, Mouse);
    if (el.isConnected) inThisPage(el, () => send("click", { ...base, detail: 1 }, Mouse));
  };

  // ── Typing ───────────────────────────────────────────────────────────────
  const TEXT_INPUTS = /^(text|search|url|tel|email|password|number|)$/;
  const isTextInput = (el) => el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && TEXT_INPUTS.test((el.getAttribute("type") || "").toLowerCase()));

  const command = (el, name, value) => {
    const doc = el.ownerDocument;
    try {
      return typeof doc.execCommand === "function" && doc.execCommand(name, false, value);
    } catch {
      return false;
    }
  };

  const fire = (el, type) => el.dispatchEvent(new (el.ownerDocument.defaultView.Event)(type, { bubbles: true }));

  /** Sets a value the way React sees it: through the element's own native setter. */
  const setNativeValue = (el, value) => {
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value");
    if (desc && typeof desc.set === "function") desc.set.call(el, value);
    else el.value = value;
    fire(el, "input");
  };

  const insert = (el, text) => (text ? command(el, "insertText", text) : command(el, "delete"));

  /** Replaces what a field or a rich editor holds. Returns a note when the page kept something else. */
  const type = (el, value) => {
    const text = String(value == null ? "" : value);
    el.focus();
    if (!("value" in el) && editable(el)) {
      const selection = el.ownerDocument.defaultView.getSelection();
      selection.selectAllChildren(el);
      if (!insert(el, text) && (text || clean(el.textContent))) {
        el.textContent = text;
        fire(el, "input");
      }
      return "";
    }
    const before = el.value;
    if (isTextInput(el) && typeof el.select === "function") {
      el.select();
      insert(el, text);
    }
    // Still the old value: the browser took no typed text here (a date, a range, no execCommand).
    if (el.value === before && before !== text) setNativeValue(el, text);
    fire(el, "change");
    if (el.value === text) return "";
    const secret = (el.getAttribute("type") || "").toLowerCase() === "password";
    return secret ? "The page changed what was typed." : `The field now holds “${clean(el.value, 80)}”, not exactly what was typed.`;
  };

  // ── Keys ─────────────────────────────────────────────────────────────────
  const KEYS = {
    Enter: 13, Tab: 9, Escape: 27, " ": 32, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39,
    ArrowDown: 40, Home: 36, End: 35, PageUp: 33, PageDown: 34, Shift: 16, Control: 17, Alt: 18, Meta: 91,
  };
  const ALIASES = { space: " ", esc: "Escape", return: "Enter", del: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight" };
  const MODIFIERS = { shift: "shiftKey", control: "ctrlKey", ctrl: "ctrlKey", alt: "altKey", option: "altKey", meta: "metaKey", cmd: "metaKey", command: "metaKey" };

  /** "Shift+Tab", "Meta+a" or "Enter" as keyboard event fields. */
  const parseKey = (said) => {
    const raw = String(said == null ? "" : said);
    // "+" itself, and "Shift++".
    const parts = raw === "+" ? ["+"] : raw.replace(/\+\+$/, "+plus").split("+");
    const last = parts.pop();
    const mods = {};
    for (const part of parts) {
      const mod = MODIFIERS[part.trim().toLowerCase()];
      if (!mod) return { error: `Unknown modifier “${clean(part, 20)}”. Use Shift, Control, Alt or Meta.` };
      mods[mod] = true;
    }
    let key = last === "plus" && parts.length ? "+" : ALIASES[last.trim().toLowerCase()] || (last === " " ? " " : last.trim());
    const named = Object.keys(KEYS).find((name) => name.toLowerCase() === key.toLowerCase());
    if (named) key = named;
    if (!key || (!named && key.length > 1 && !/^F\d{1,2}$/i.test(key))) return { error: `Unknown key “${clean(last, 20)}”.` };
    if (key.length === 1 && mods.shiftKey) key = key.toUpperCase();
    const letter = /^[a-z]$/i.test(key);
    const code = key === " " ? "Space" : letter ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
    const keyCode = KEYS[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    return { key, code, keyCode, which: keyCode, ...mods };
  };

  const isPrintable = (k) => k.key.length === 1 && !k.ctrlKey && !k.metaKey;
  /** Whether the key writes or removes text in a field. */
  const editsText = (said) => {
    const k = parseKey(said);
    return !k.error && (isPrintable(k) || k.key === "Backspace" || k.key === "Delete");
  };
  /** Whether the key presses the element it is on, as a click does. */
  const pressesElement = (said) => {
    const k = parseKey(said);
    return !k.error && (k.key === "Enter" || k.key === " ");
  };

  const tabStops = () => {
    const stops = [];
    const walk = (el) => {
      if (el.__lotusOwn || !isDrawn(el)) return;
      if (el.tabIndex >= 0 && !isDisabled(el) && isVisible(el) && !/^i?frame$/i.test(el.tagName)) stops.push(el);
      for (const child of childrenOf(el)) walk(child);
    };
    if (document.body) walk(document.body);
    return stops;
  };

  /** Enter in a field: the form's own button, else the form. `lenient` sends it past a disabled button. */
  const submitForm = (el, lenient) => {
    const form = el.form;
    if (!form) return "";
    const button = Array.from(form.elements).find((item) => /^(submit|image)$/.test(item.type || ""));
    if (button && !isDisabled(button)) inThisPage(button, () => button.click());
    else if (button && !lenient) return "The form's button is disabled, so Enter sent nothing.";
    else if (typeof form.requestSubmit === "function") inThisPage(el, () => form.requestSubmit());
    else fire(form, "submit");
    return "";
  };

  const isPressable = (el) => Boolean(el.matches && el.matches("button, a[href], summary, input[type=button], input[type=submit], input[type=reset], input[type=image]"));

  const step = (el, by) => {
    if (el.tagName === "SELECT") {
      const next = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + by));
      if (next === el.selectedIndex) return true;
      el.selectedIndex = next;
    } else if (/^(number|range)$/.test(el.type || "")) {
      if (by > 0) el.stepDown();
      else el.stepUp();
    } else if (el.type === "radio" && el.name) {
      const group = Array.from(el.getRootNode().querySelectorAll("input[type=radio]")).filter((r) => r.name === el.name && r.form === el.form && !isDisabled(r));
      const next = group[(group.indexOf(el) + by + group.length) % group.length];
      next.focus();
      next.click();
      return true;
    } else return false;
    fire(el, "input");
    fire(el, "change");
    return true;
  };

  /** What the browser itself does for a key; a script's key event does nothing on its own. */
  const keyDefault = (el, k, lenient) => {
    const text = isTextInput(el);
    const rich = !text && editable(el);
    const writable = (text || rich) && !el.readOnly;
    const across = { ArrowLeft: "left", ArrowRight: "right" }[k.key];
    const along = { ArrowUp: -1, ArrowDown: 1 }[k.key];
    if ((k.metaKey || k.ctrlKey) && k.key.toLowerCase() === "a") {
      if (text) el.select();
      else el.ownerDocument.defaultView.getSelection().selectAllChildren(rich ? el : el.ownerDocument.body);
      return "";
    }
    if (k.metaKey || k.ctrlKey) return "";
    if (k.key === "Tab") {
      const stops = tabStops();
      const next = stops[(stops.indexOf(el) + (k.shiftKey ? -1 : 1) + stops.length) % stops.length] || stops[0];
      if (next) next.focus();
      if (next && isTextInput(next)) next.select();
      return "";
    }
    if (k.key === "Escape") {
      const dialog = closest(el, "dialog[open]") || Array.from(document.querySelectorAll("dialog[open]")).pop();
      if (dialog && dialog.dispatchEvent(new (dialog.ownerDocument.defaultView.Event)("cancel", { cancelable: true }))) dialog.close();
      return "";
    }
    if (k.key === "Enter") {
      if (isPressable(el)) inThisPage(el, () => el.click());
      else if (el.tagName === "TEXTAREA" && writable) command(el, "insertText", "\n");
      else if (rich) command(el, k.shiftKey ? "insertLineBreak" : "insertParagraph");
      else if (el.tagName === "INPUT") return submitForm(el, lenient);
      return "";
    }
    if (k.key === " " && !writable) {
      if ((isPressable(el) && el.tagName !== "A") || /^(checkbox|radio)$/.test(el.type || "")) inThisPage(el, () => el.click());
      else (document.scrollingElement || document.documentElement).scrollBy?.({ top: innerHeight * (k.shiftKey ? -0.8 : 0.8) });
      return "";
    }
    if (writable && isPrintable(k)) command(el, "insertText", k.key);
    else if (writable && k.key === "Backspace") command(el, "delete");
    else if (writable && k.key === "Delete") command(el, "forwardDelete");
    else if (along && step(el, along)) return "";
    else if ((text || rich) && (across || k.key === "Home" || k.key === "End")) {
      const way = across || (k.key === "Home" ? "backward" : "forward");
      el.ownerDocument.defaultView.getSelection().modify?.(k.shiftKey ? "extend" : "move", way, across ? "character" : "lineboundary");
    } else if (!text && !rich) {
      const page = document.scrollingElement || document.documentElement;
      const by = { ArrowUp: -40, ArrowDown: 40, PageUp: -innerHeight * 0.9, PageDown: innerHeight * 0.9, Home: -page.scrollHeight, End: page.scrollHeight }[k.key];
      if (by) page.scrollBy?.({ top: by });
    }
    return "";
  };

  /** One key press on `el`, or on whatever has the keyboard. Returns `{ error }` or `{ note }`. */
  const pressKey = (el, said, lenient) => {
    const k = parseKey(said);
    if (k.error) return k;
    if (el) el.focus();
    const target = el || activeElement() || document.body;
    const Key = target.ownerDocument.defaultView.KeyboardEvent;
    const init = { ...k, bubbles: true, cancelable: true, composed: true };
    let note = "";
    let goesOn = target.dispatchEvent(new Key("keydown", init));
    if (goesOn && (isPrintable(k) || k.key === "Enter")) goesOn = target.dispatchEvent(new Key("keypress", init));
    // The keydown may have moved the keyboard (a menu closing): the default follows it.
    const now = target.isConnected ? target : activeElement() || document.body;
    if (goesOn && now === target) note = keyDefault(target, k, lenient);
    const up = activeElement();
    (up && up !== document.body ? up : now).dispatchEvent(new (now.ownerDocument.defaultView.KeyboardEvent)("keyup", init));
    return { note };
  };

  const selectOptions = (el, values) => {
    const wanted = new Set((Array.isArray(values) ? values : [values]).map(String));
    let matched = 0;
    const options = Array.from(el.options || []).map((opt) => [opt, wanted.has(opt.value) || wanted.has(opt.label) || wanted.has(opt.text)]);
    if (!options.some(([, on]) => on)) return 0;
    for (const [opt, on] of options) {
      opt.selected = on;
      if (on) matched += 1;
    }
    fire(el, "input");
    fire(el, "change");
    return matched;
  };

  globalThis.__lotusHands = {
    frameDocument, childrenOf, parentOf, closest, roots, queryAll, isVisible, isDrawn, isShown, pageText, activeElement, styleOf,
    box, reach, describe, isDisabled, blocked, intoView, click, type, pressKey, submitForm, selectOptions, editsText, pressesElement,
  };
})();
