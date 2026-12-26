import type { BoardShape } from "./board-shapes";

const rect = (x: number, y: number, w: number, h: number, more: Partial<BoardShape> = {}): BoardShape => ({ k: "rect", x, y, w, h, ...more });
const text = (x: number, y: number, words: string, size = 14): BoardShape => ({ k: "text", x, y, w: words.length * size * 0.55, h: size * 1.4, text: words, size });
const arrow = (x: number, y: number, w: number, h: number): BoardShape => ({ k: "arrow", x, y, w, h });

/** What an empty panel offers: pictures of things worth asking for. The picture is only a hint; the agent draws its own. */
export const BOARD_STARTERS: ReadonlyArray<{ title: string; ask: string; shapes: readonly BoardShape[] }> = [
  {
    title: "Settings drawer",
    ask: "Draw a settings drawer on the right side of an app screen",
    shapes: [
      rect(0, 0, 640, 400), { k: "line", x: 0, y: 44, w: 380, h: 0 }, text(20, 16, "acme-web"),
      rect(380, 0, 260, 400), text(404, 24, "Settings", 18), text(404, 72, "Name"), rect(404, 94, 212, 36),
      text(404, 158, "Email updates"), rect(580, 156, 36, 20, { fill: "solid" }), text(404, 200, "Dark mode"), rect(580, 198, 36, 20, { fill: "soft" }),
      rect(404, 340, 212, 38, { fill: "solid" }),
    ],
  },
  {
    title: "Login form",
    ask: "Draw a login form",
    shapes: [
      rect(170, 10, 300, 360), text(200, 40, "Sign in", 20), text(200, 86, "Email"), rect(200, 108, 240, 36),
      text(200, 164, "Password"), rect(200, 186, 240, 36), rect(200, 250, 240, 38, { fill: "solid" }), text(200, 314, "Forgot your password?"),
    ],
  },
  {
    title: "Checkout flow",
    ask: "Draw a checkout flow, with what happens when the payment fails",
    shapes: [
      rect(0, 150, 140, 64), arrow(146, 182, 68, 0), rect(220, 150, 140, 64), arrow(366, 182, 68, 0),
      rect(440, 150, 160, 64), arrow(290, 220, 0, 68), rect(220, 294, 140, 56, { fill: "soft" }),
    ],
  },
];
