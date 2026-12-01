/**
 * The card a hovered terminal link shows (mockups/link-router.html §3): the full address, and
 * where a click and a ⌘-click open it. One element for the whole app, under `<body>`, so no pane
 * clips it.
 *
 * Terminal links have no element of their own to hang a `title` on (xterm draws them), and a
 * native tooltip only shows the address.
 */
import { linkClickHint } from "./link-router";

const SHOW_DELAY_MS = 250;
const GAP = 14;
const EDGE = 8;

let tip: HTMLDivElement | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

function element(): HTMLDivElement {
  if (tip?.isConnected) return tip;
  tip = document.createElement("div");
  tip.className = "ui-link-tip";
  tip.setAttribute("role", "tooltip");
  document.body.appendChild(tip);
  return tip;
}

function place(card: HTMLDivElement, x: number, y: number) {
  const { width, height } = card.getBoundingClientRect();
  const left = Math.max(EDGE, Math.min(x, window.innerWidth - width - EDGE));
  const below = y + GAP;
  const top = below + height + EDGE > window.innerHeight ? Math.max(EDGE, y - GAP - height) : below;
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

/** Shows the card for `url` near the pointer, after a short pause. Nothing for a non-web link. */
export function showLinkTip(url: string, pointer: { clientX: number; clientY: number } | null | undefined) {
  if (typeof document === "undefined") return;
  const hint = linkClickHint(url);
  hideLinkTip();
  if (!hint || !pointer) return;
  if (!listening) {
    listening = true;
    // Typing or scrolling moves the text under the pointer without a leave.
    window.addEventListener("keydown", hideLinkTip, true);
    window.addEventListener("wheel", hideLinkTip, { capture: true, passive: true });
  }
  const { clientX, clientY } = pointer;
  timer = setTimeout(() => {
    timer = null;
    const card = element();
    const address = document.createElement("span");
    address.className = "ui-link-tip-url";
    address.textContent = url;
    const where = document.createElement("span");
    where.textContent = hint;
    card.replaceChildren(address, where);
    card.dataset.show = "true";
    place(card, clientX, clientY);
  }, SHOW_DELAY_MS);
}

export function hideLinkTip() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (tip) delete tip.dataset.show;
}
