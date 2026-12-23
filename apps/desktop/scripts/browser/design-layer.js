/*
 * Lotus Browser — Design Mode, part 2: the layer it draws on, over the page and out of its reach.
 *
 * A closed shadow root on <html>, in the top layer. Nodes are built by hand and styled with a
 * constructed sheet, so a page with a strict Content-Security-Policy (or Trusted Types) still shows
 * the card. The sizes and colours follow mockups/browser-design-mode.html; the colours of the card
 * come from Lotus (`start`), the marks are two-tone so they show on any page.
 */
(() => {
  if (globalThis.__lotusLayer) return;

  const SHEET = `
:host{--ui:-apple-system,"SF Pro Text",system-ui,sans-serif;--mono:ui-monospace,Menlo,monospace}
*{box-sizing:border-box}
[hidden]{display:none!important}
button,input,textarea{font:inherit;color:inherit;letter-spacing:inherit}
button{cursor:pointer;border:0;background:none;padding:0}
button:focus-visible,input:focus-visible{outline:2px solid var(--muted);outline-offset:1px}
svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round;display:block}
.o{position:absolute;outline:1.5px solid #181512;box-shadow:0 0 0 3px rgba(255,255,255,.9);border-radius:2px}
.o.hov{outline-width:1px;box-shadow:0 0 0 2px rgba(255,255,255,.75)}
.o.more{outline-style:dashed}
.tag{position:absolute;left:-1px;bottom:calc(100% + 5px);white-space:nowrap;background:#181512;color:#fff;border-radius:5px;padding:2px 7px;font:11px/1.45 var(--mono)}
.tag.up{margin-bottom:9px}.tag.in{bottom:auto;top:calc(100% + 5px)}
.tag i{font-style:normal;opacity:.65;margin-left:6px}
.pin{position:absolute;pointer-events:auto;min-width:22px;height:22px;padding:0 6px;border-radius:99px;background:#181512;color:#fff;box-shadow:0 0 0 2px #fff,0 3px 8px rgba(0,0,0,.25);font:600 11.5px/22px var(--ui);text-align:center;transition:scale .15s}
.pin:hover,.pin[data-on]{scale:1.14}
.pin.wait{opacity:.5;pointer-events:none}
.card{position:absolute;pointer-events:auto;width:272px;max-height:calc(100% - 16px);overflow:auto;background:var(--surface);color:var(--text);border-radius:13px;box-shadow:var(--pop);font:13px/1.5 var(--ui);text-align:left}
@media (prefers-reduced-motion:no-preference){.card.new{animation:in .16s cubic-bezier(.2,.8,.2,1)}@keyframes in{from{opacity:0;translate:0 5px}}}
.path{display:flex;align-items:center;gap:1px;padding:8px 6px 0 9px;color:var(--quiet);min-width:0;cursor:grab;touch-action:none;font:11px/1.4 var(--mono)}
.path:active{cursor:grabbing}
.cr{display:flex;flex:0 1 auto;margin-right:auto;min-width:0;overflow:hidden}
.cr button{flex:0 1 auto;min-width:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 4px;border-radius:5px}
.cr button:hover,.x:hover{background:var(--tint);color:var(--text)}
.cr button:last-child{color:var(--text);flex-shrink:0;max-width:130px}
.x{width:24px;height:24px;border-radius:6px;display:grid;place-items:center;flex:none}
.x svg{width:13px;height:13px}
textarea{display:block;width:100%;border:0;outline:0;background:none;resize:none;padding:5px 13px 6px;min-height:46px;max-height:140px}
textarea::placeholder{color:var(--quiet)}
.act{display:flex;align-items:center;gap:4px;padding:0 8px 8px}
.act i{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-style:normal;font-size:11.5px;color:var(--muted)}
.ic{width:28px;height:28px;border-radius:8px;display:grid;place-items:center;color:var(--muted);flex:none}
.ic:hover{background:var(--tint);color:var(--text)}.ic[aria-pressed=true]{background:var(--tint-2);color:var(--text)}
.done{height:28px;padding:0 12px;border-radius:8px;background:var(--accent);color:var(--on-accent);font-weight:600;font-size:12.5px;flex:none}
.adj{border-top:1px solid var(--line);padding:9px 13px 11px;display:grid;grid-template-columns:minmax(0,1fr);gap:7px}
.r{display:grid;grid-template-columns:62px minmax(0,1fr);align-items:center;gap:8px;min-height:26px}
.r>span{color:var(--muted);font-size:12px}
.r.ch>span{color:var(--text);font-weight:600}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.n{display:flex;align-items:center;height:26px;border-radius:7px;background:var(--tint);padding-right:7px;color:var(--quiet);font-size:11px}
.n:focus-within{box-shadow:0 0 0 1.5px var(--muted)}
.n label{padding:0 6px 0 8px;height:100%;display:flex;align-items:center;cursor:ew-resize;touch-action:none;user-select:none;-webkit-user-select:none}
.n label:hover{color:var(--text)}
.n input{width:100%;min-width:0;border:0;padding:0;background:none;outline:0!important;font-size:12px;color:var(--text);font-variant-numeric:tabular-nums}
.seg{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:var(--tint);border-radius:7px;padding:2px}
.seg button{height:22px;border-radius:5px;font-size:11.5px;color:var(--muted)}
.seg button[aria-pressed=true]{background:var(--surface);color:var(--text);box-shadow:var(--edge)}
.sw{display:flex;gap:5px;align-items:center}
.sw button{width:20px;height:20px;border-radius:6px;box-shadow:inset 0 0 0 1px rgba(128,120,110,.45)}
.sw button[aria-pressed=true]{outline:2px solid var(--text);outline-offset:1.5px}
.sw input{width:22px;height:22px;padding:0;border:0;background:none}
.undo{justify-self:start;margin-left:-7px;padding:2px 7px;border-radius:6px;font-size:12px;color:var(--muted)}
.undo:hover{background:var(--tint);color:var(--text)}`;

  const PATHS = {
    x: ["M18 6 6 18M6 6l12 12"],
    mic: ["M12 2a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z", "M5 11a7 7 0 0 0 14 0M12 18v4"],
    adjust: ["M4 7h9M19 7h1M4 17h1M11 17h9", "M18.500 7a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z", "M10.500 17a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z"],
  };
  const host = document.createElement("lotus-design");
  host.__lotusOwn = true;
  const root = host.attachShadow({ mode: "closed" });
  const css = { all: "initial", position: "fixed", inset: "0", width: "100%", height: "100%", "max-width": "none", "max-height": "none", margin: "0", padding: "0", border: "0", background: "transparent", overflow: "visible", "pointer-events": "none", "z-index": "2147483647", direction: "ltr" };
  for (const [name, value] of Object.entries(css)) host.style.setProperty(name, value, "important");
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(SHEET);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement("style");
    style.textContent = SHEET;
    root.append(style);
  }
  const marks = document.createElement("div");
  root.append(marks);
  /** In the top layer, and inside an open modal dialog: everything outside one cannot be clicked. */
  const mount = () => {
    let modal = null;
    try {
      modal = Array.from(document.querySelectorAll("dialog:modal")).pop() || null;
    } catch {
      // No :modal here.
    }
    const parent = modal || document.documentElement;
    if (host.parentNode === parent) return;
    parent.append(host);
    try {
      host.setAttribute("popover", "manual");
      host.showPopover();
    } catch {
      // No popover: the z-index has to do.
    }
  };
  // What happens in the card stays there: a page's shortcuts, focus traps and "click outside" do not see it.
  for (const type of ["keydown", "keyup", "keypress", "input", "beforeinput", "change", "paste", "copy", "cut", "focusin", "focusout", "pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel", "contextmenu"]) {
    host.addEventListener(type, (event) => event.stopPropagation());
  }

  const h = (tag, props = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
      else if (key in el && key !== "list") el[key] = value;
      else el.setAttribute(key, value);
    }
    el.append(...children.filter((child) => child !== null && child !== undefined));
    return el;
  };
  const icon = (name) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    for (const d of PATHS[name]) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  };

  globalThis.__lotusLayer = { host, root, marks, mount, h, icon };
})();
