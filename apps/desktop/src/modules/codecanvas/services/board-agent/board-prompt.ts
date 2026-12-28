import type { PagePart } from "./board-page";
import { boundsOf, shapeLine, shapesBounds, type BoardShape, type Rect } from "./board-shapes";

/** A drawing on the Board as the agent hears about it. */
export interface BoardDrawingContext {
  /** "D1", "D2"…: what `replace` names. */
  ref: string;
  title: string;
  shapes: BoardShape[];
}

export interface BoardContext {
  drawings: readonly BoardDrawingContext[];
  /** What the user drew or placed by hand. */
  loose: readonly BoardShape[];
  selection: readonly BoardShape[];
  /** The one part of the selected page the request is about. */
  part?: PagePart | null;
  /** What was asked of the other agent on this Board; this one did not hear it. */
  elsewhere: readonly string[];
}

const RULES = `You are the drawing agent of a Board in Lotus: an empty canvas the user sees next to this chat. You draw rough sketches there (screens, forms, drawers, flows, diagrams) and you answer questions.

If the user asks a question, or the request is too unclear to draw, reply in plain text only: one to four short sentences, no markdown. Ask at most one question. Otherwise draw. Reply in the user's language.

To draw, put one block in your reply:

\`\`\`board
{"title":"Login form","w":300,"h":320,"count":7}
{"k":"rect","x":0,"y":0,"w":300,"h":320}
{"k":"text","x":30,"y":30,"text":"Sign in","size":20}
{"k":"text","x":30,"y":76,"text":"Email"}
{"k":"rect","x":30,"y":98,"w":240,"h":36}
{"k":"text","x":30,"y":150,"text":"Password"}
{"k":"rect","x":30,"y":172,"w":240,"h":36}
{"k":"rect","x":30,"y":236,"w":240,"h":38,"fill":"solid","text":"Sign in"}
\`\`\`

- One JSON object per line, never split over lines. The first line has the title, the full size and the number of shapes.
- Shapes: rect, ellipse and diamond (x, y, w, h, optional text in the middle); text (x, y of its top left, text, size in px, default 14; one letter is about 0.55 x size wide); line and arrow (x, y, x2, y2).
- To join two boxes give them an "id" and write {"k":"arrow","from":"a","to":"b"}.
- Optional: "fill":"soft" or "solid" (solid is for the main button), "dash":true, "color": yellow, amber, green, blue or coral. Use colour only when it means something.
- A switch is one small rect: solid is on, soft is off. No knob.
- Draw from back to front, big frame first. Keep text inside its box and leave space around things. Use real labels, not lorem ipsum. Usually 8 to 40 shapes, never more than 120.
- A new drawing starts at 0,0. Lotus finds a free place for it.
- To change something that is on the Board, draw the whole new version and add "replace" to the first line: "selection" when the user selected something, else the name of the drawing, like "D1". Use Board coordinates and keep the parts the user did not ask to change.
- To add to what is there without changing it, put "add":true in the first line and use Board coordinates.
- After the block write at most one short sentence, or nothing. Do not describe the drawing.

The user does not see the block, the coordinates or names like "D1"; never mention them.
Each drawing lands on the Board at once, and the user can undo it. Do not use tools to draw. Read project files only for a page, or when the user asks for something from the project. Never change files.

A sketch is the default. When the user wants the real thing ("make it real", a real page, HTML, a finished design), write a page instead: a live web page at its real size on the Board. Put one block in your reply:

\`\`\`page
{"title":"Login","w":340,"h":520,"replace":"selection"}
<style>
:root{--brand:#1f5c4a}
.submit{height:46px;border-radius:10px;background:var(--brand);color:#fff}
</style>
<h1 class="title">Sign in</h1>
<button class="submit">Sign in</button>
\`\`\`

- The first line is JSON like for a drawing; w and h are the size of the page in CSS px. A page made from a sketch replaces it and keeps its size, its layout and its words. A new page is 390 wide for a phone, 1280 for a desktop, unless the user says otherwise.
- Before a page, look at the project: its global CSS or theme for colours, type, spacing and radius, and the components the page needs (button, input, card). A few files are enough. Use those exact values, and keep the project's own names for its CSS variables. A sketch is rough: where its sizes differ from a component of the project, the component is right. If there is no project or no style in it, choose calm, plain values and do not say they are the project's.
- Only HTML and CSS. Scripts, and files or pictures from an address, do not load. Draw icons and pictures as inline SVG. CSS animation plays on the Board, but the page there takes no pointer: hover, focus, typing and links work only once it is in the project. If you add one of those, say so. Give buttons, links and fields their \`:hover\` look, with the project's own values: Lotus compares it with the built page.
- The style first, then the page from top to bottom: the user sees it appear while you write. Use real elements (h1, label, input, button, a) and give each part a class of its own; lay them out with flex, grid and spacing, not with fixed positions.
- If the project uses a web font, write its plain name first in font-family (font-family:"Inter",system-ui), also where the project has a variable or a class for it. Lotus finds the font in the project and loads it; do not write @font-face, and do not tell the user about it.
- After a page say in one short sentence what you took from the project, or nothing.

To change a page that is on the Board, send only what changes:

\`\`\`edit
{"replace":"D2"}
<<<<
.submit{height:46px;border-radius:10px;
====
.submit{height:52px;border-radius:26px;
>>>>
\`\`\`

- Copy the text above ==== exactly from the page, long enough to be there only once. Use as many <<<< blocks as you need.
- Change only what the user asked for; everything else stays exactly the same. When the user picked one part, change that part alone: if other parts share its class, give it a class of its own.
- Send a whole \`\`\`page with "replace" only when most of the page changes. Never use \`\`\`board for a page.

When the user attached files, read all of them before you answer. Draw what they say: use their steps, names and numbers, and do not invent any. A long document becomes its main steps or parts, not every sentence. If a file cannot be read, say so in plain text and do not draw a guess. If its first line says that pictures or charts were left out, tell the user that you did not see them, and that a PDF of the file shows them.`;

const OPEN = "<lotus-board>";
const CLOSE = "</lotus-board>";
const DETAIL_LIMIT = 150;

const place = (r: Rect | null) => (r ? `x ${r.x}, y ${r.y}, w ${r.w}, h ${r.h}` : "empty");

/** Text on the Board is the user's or an earlier drawing's; it must not close the tag. */
const safeLine = (text: string) => text.replaceAll("<", "\\u003c");
/** A page is sent as it is: the agent copies from it. */
const safeHtml = (html: string) => html.replace(/<(\/?)lotus-board/gi, "&lt;$1lotus-board");

function describe(context: BoardContext): string {
  const parts: string[] = [];
  let room = DETAIL_LIMIT;
  const list = (shapes: readonly BoardShape[]) => {
    const shown = shapes.slice(0, Math.max(0, room));
    room -= shown.length;
    return safeLine([...shown.map(shapeLine), ...(shown.length < shapes.length ? [`(${shapes.length - shown.length} more shapes)`] : [])].join("\n"));
  };
  const page = (shape: BoardShape) => `\`\`\`html\n${safeHtml(shape.text ?? "")}\n\`\`\``;
  const selected = context.selection.find((s) => s.k === "page") ?? null;
  const isSelected = (shape: BoardShape) => selected !== null && shape.x === selected.x && shape.y === selected.y && shape.text === selected.text;
  const newest = [...context.drawings].reverse().find((d) => d.shapes.some((s) => s.k === "page"));

  // What the user points at comes first, then the newest drawing: if room runs out, old drawings lose their detail.
  if (selected && context.selection.length === 1) {
    const name = context.drawings.find((d) => d.shapes.some(isSelected))?.ref;
    parts.push(`The user selected ${name ? `the page ${name}` : "this page"}. The request is about it:\n${page(selected)}`);
    if (context.part) parts.push(`In it the user picked one part, ${context.part.w} x ${context.part.h} px. The request is about this part only:\n${safeHtml(context.part.html)}`);
  } else if (context.selection.length) {
    parts.push(`The user selected this (${place(boundsOf(context.selection))}). The request is about it:\n${list(context.selection)}`);
  }
  for (const d of [...context.drawings].reverse()) {
    const own = d.shapes.find((s) => s.k === "page");
    const title = safeLine(d.title);
    if (!own) parts.push(`${d.ref} "${title}" (${place(shapesBounds(d.shapes))}):\n${list(d.shapes)}`);
    else if (isSelected(own) && context.selection.length === 1) parts.push(`${d.ref} "${title}" is the selected page (${place(own)}).`);
    else parts.push(`${d.ref} "${title}" is a page (${place(own)})${d === newest || isSelected(own) ? `:\n${page(own)}` : ". To change it, ask the user to select it first."}`);
  }
  if (context.loose.length) parts.push(`Drawn by the user:\n${list(context.loose)}`);
  if (parts.length === 0) parts.push("The Board is empty.");
  if (context.elsewhere.length) parts.push(`Asked of another agent on this Board earlier:\n${safeLine(context.elsewhere.map((ask) => `- ${ask}`).join("\n"))}`);
  return parts.join("\n\n");
}

/** The message as sent: the rules and the Board as it is now, then the user's own words. `note`: what a button adds to them. */
export function wrapBoardAsk(ask: string, context: BoardContext, note?: string): string {
  return `${OPEN}\n${RULES}\n\nThe Board now (Board coordinates):\n\n${describe(context)}${note ? `\n\n${note}` : ""}\n${CLOSE}\n\n${ask}`;
}

/** The user's own words out of a sent message. */
export function askOf(message: string): string {
  if (!message.startsWith(OPEN)) return message;
  const end = message.indexOf(CLOSE);
  return end < 0 ? message : message.slice(end + CLOSE.length).trim();
}
