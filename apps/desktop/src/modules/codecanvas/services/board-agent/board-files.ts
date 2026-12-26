import type { Attachment } from "@/modules/chat/domain/thread-event";
import { BOARD_AGENT_NAME, type BoardAgentRunner } from "./board-agent-store";

const SHEETS = /\.(xlsx?|ods|numbers)$/i;
const OFFICE = /\.(docx?|pptx?|odt|odp|pages|key)$/i;

/**
 * Why this agent cannot read the file. Claude opens PDF, text and images, but its Read tool turns Office files down and
 * a Board declines commands. Codex unpacks them with one (both checked with real files, 2026-12-26).
 */
export function boardFileProblem(runner: BoardAgentRunner, file: Attachment): string | null {
  if (runner !== "claude") return null;
  if (SHEETS.test(file.name)) return `${BOARD_AGENT_NAME.claude} needs this as CSV`;
  return OFFICE.test(file.name) ? `${BOARD_AGENT_NAME.claude} needs this as PDF` : null;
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
