let context: CanvasRenderingContext2D | null | undefined;

/** Width of a line in the canvas's "normal" font, as ShapeNode measures it. An estimate where there is no canvas (tests). */
export function measureBoardText(line: string, px: number): number {
  if (context === undefined) context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!context) return line.length * px * 0.55;
  context.font = `${px}px "Nunito", sans-serif`;
  return context.measureText(line).width;
}
