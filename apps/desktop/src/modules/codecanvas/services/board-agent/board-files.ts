import type { Attachment } from "@/modules/chat/domain/thread-event";
import { BOARD_AGENT_NAME, type BoardAgentRunner } from "./board-agent-store";


/** Not readable by Claude, and not by Lotus either; it takes the text out of .docx, .xlsx and .pptx (office.rs). */
const CLOSED = /\.(doc|ppt|odt|odp|pages|key)$/i;

/** Why this agent cannot read the file. Codex gets a chance: it can run a command that unpacks one. */
export function boardFileProblem(runner: BoardAgentRunner, file: Attachment): string | null {
  if (runner !== "claude") return null;
  if (/\.numbers$/i.test(file.name)) return `${BOARD_AGENT_NAME.claude} needs this as CSV`;
  return CLOSED.test(file.name) ? `${BOARD_AGENT_NAME.claude} needs this as PDF` : null;
}

export interface BoardIdea {
  title: string;
  ask: string;
}

const FROM_DOCUMENT: readonly BoardIdea[] = [
  { title: "Draw the process", ask: "Draw the process as a flow chart" },
  { title: "Mind map", ask: "Draw a mind map of the main points" },
  { title: "Timeline", ask: "Draw a timeline" },
];
const FROM_IMAGE: readonly BoardIdea[] = [{ title: "Redraw it", ask: "Redraw this image as shapes I can edit" }];

/** One-click asks for what is attached. */
export function boardIdeas(files: readonly Attachment[]): readonly BoardIdea[] {
  if (files.length === 0) return [];
  return files.some((f) => f.kind === "file") ? FROM_DOCUMENT : FROM_IMAGE;
}
