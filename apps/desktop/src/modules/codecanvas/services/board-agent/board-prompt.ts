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
Each drawing lands on the Board at once, and the user can undo it. Do not use tools to draw. Read project files only when the user asks for something from the project. Never change files.

When the user attached files, read all of them before you answer. Draw what they say: use their steps, names and numbers, and do not invent any. A long document becomes its main steps or parts, not every sentence. If a file cannot be read, say so in plain text and do not draw a guess. If its first line says that pictures or charts were left out, tell the user that you did not see them, and that a PDF of the file shows them.`;

const OPEN = "<lotus-board>";
const CLOSE = "</lotus-board>";
const DETAIL_LIMIT = 150;

const place = (r: Rect | null) => (r ? `x ${r.x}, y ${r.y}, w ${r.w}, h ${r.h}` : "empty");

function describe(context: BoardContext): string {
  const parts: string[] = [];
  let room = DETAIL_LIMIT;
  const list = (shapes: readonly BoardShape[]) => {
    const shown = shapes.slice(0, Math.max(0, room));
    room -= shown.length;
    return [...shown.map(shapeLine), ...(shown.length < shapes.length ? [`(${shapes.length - shown.length} more shapes)`] : [])].join("\n");
  };
  // What the user points at comes first, then the newest drawing: if room runs out, old drawings lose their detail.
  if (context.selection.length) parts.push(`The user selected this (${place(boundsOf(context.selection))}). The request is about it:\n${list(context.selection)}`);
  for (const d of [...context.drawings].reverse()) parts.push(`${d.ref} "${d.title}" (${place(shapesBounds(d.shapes))}):\n${list(d.shapes)}`);
  if (context.loose.length) parts.push(`Drawn by the user:\n${list(context.loose)}`);
  if (parts.length === 0) parts.push("The Board is empty.");
  if (context.elsewhere.length) parts.push(`Asked of another agent on this Board earlier:\n${context.elsewhere.map((ask) => `- ${ask}`).join("\n")}`);
  return parts.join("\n\n");
}

/** The message as sent: the rules and the Board as it is now, then the user's own words. */
export function wrapBoardAsk(ask: string, context: BoardContext): string {
  // Text on the Board is the user's or an earlier drawing's; it must not close the tag.
  const board = describe(context).replaceAll("<", "\\u003c");
  return `${OPEN}\n${RULES}\n\nThe Board now (Board coordinates):\n\n${board}\n${CLOSE}\n\n${ask}`;
}

/** The user's own words out of a sent message. */
export function askOf(message: string): string {
  if (!message.startsWith(OPEN)) return message;
  const end = message.indexOf(CLOSE);
  return end < 0 ? message : message.slice(end + CLOSE.length).trim();
}
