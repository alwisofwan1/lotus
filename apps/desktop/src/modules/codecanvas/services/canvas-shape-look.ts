import rough from "roughjs";
import type { CanvasShapeKind, CanvasShapeStyle } from "../types/canvas";
import { linearRoughPaths } from "./canvas-linear";
import { roughNodeOptions } from "./canvas-rough";
import { FONT_FAMILIES, FONT_SIZE_CLAMP, FONT_SIZE_CQH, FONT_SIZE_PX, SHAPE_DEFAULTS, normalizeShapeStrokeWidth } from "./shape-defaults";

/** How a drawn shape looks: on the canvas (ShapeNode) and in a picture of the Board (board-export). */

const FONT_FAMILY_CSS = Object.fromEntries(FONT_FAMILIES) as Record<NonNullable<CanvasShapeStyle["fontFamily"]>, string>;

/**
 * Inline typography for a text shape's content/editor. Font size is box-relative (`cqh`)
 * so it scales as the shape is resized, clamped to a readable px range.
 */
export function textTypographyStyle(style?: CanvasShapeStyle, mode: "fit" | "absolute" = "fit") {
  const tier = style?.fontSize ?? SHAPE_DEFAULTS.fontSize;
  const vAlign = style?.verticalAlign ?? SHAPE_DEFAULTS.verticalAlign;
  // Standalone text: absolute px × fontScale (box hugs the text; corner-resize scales the font).
  // Container text: fit-to-box cqh (fills shape).
  const fontSize = mode === "absolute"
    ? `${FONT_SIZE_PX[tier] * (style?.fontScale ?? 1)}px`
    : `clamp(${FONT_SIZE_CLAMP.min}px, ${FONT_SIZE_CQH[tier]}cqh, ${FONT_SIZE_CLAMP.max}px)`;
  return {
    fontFamily: FONT_FAMILY_CSS[style?.fontFamily ?? SHAPE_DEFAULTS.fontFamily],
    fontSize,
    textAlign: style?.textAlign ?? SHAPE_DEFAULTS.textAlign,
    // A text element's "stroke" is its ink color (Excalidraw); applies to centered content too.
    color: style?.strokeColor ?? SHAPE_DEFAULTS.strokeColor,
    // Vertical placement of the content within the box (label is a flex column).
    justifyContent: vAlign === "top" ? "flex-start" : vAlign === "bottom" ? "flex-end" : "center",
  } as const;
}

const generator = rough.generator();

/**
 * Build hand-drawn (rough.js) paths for a whiteboard shape. Pure given the inputs and
 * deterministic per seed, so the wobble is stable across renders. Returns [] for the
 * text shape (label only) and before the node is measured.
 */
export function buildShapeRoughPaths(
  shape: CanvasShapeKind,
  width: number,
  height: number,
  seed: number,
  style?: CanvasShapeStyle,
  points?: Array<[number, number]>,
) {
  if (!(width > 0) || !(height > 0) || shape === "text" || shape === "image") return [];
  const strokeWidth = normalizeShapeStrokeWidth(style?.strokeWidth, SHAPE_DEFAULTS.strokeWidth);
  const options = roughNodeOptions({
    seed,
    sloppiness: style?.sloppiness,
    strokeColor: style?.strokeColor ?? SHAPE_DEFAULTS.strokeColor,
    strokeWidth,
    strokeStyle: style?.strokeStyle,
    fill: style?.fill,
    fillStyle: style?.fillStyle,
  });

  if (shape === "arrow" || shape === "line" || shape === "draw") {
    // Freehand draw is a headless smooth curve through all sampled points.
    return linearRoughPaths(generator, {
      width,
      height,
      points,
      arrowType: shape === "draw" ? "curved" : style?.arrowType ?? SHAPE_DEFAULTS.arrowType,
      // Defaults are arrow-shaped; line/draw are headless unless explicitly configured.
      startArrowhead: shape === "arrow" ? style?.startArrowhead ?? SHAPE_DEFAULTS.startArrowhead : "none",
      endArrowhead: shape === "arrow" ? style?.endArrowhead ?? SHAPE_DEFAULTS.endArrowhead : "none",
      options,
    });
  }

  const inset = Math.max(2, strokeWidth / 2 + 1);
  const w = Math.max(1, width - 2 * inset);
  const h = Math.max(1, height - 2 * inset);
  const drawable =
    shape === "ellipse"
      ? generator.ellipse(width / 2, height / 2, w, h, options)
      : shape === "diamond"
        ? generator.polygon(
            [[width / 2, inset], [width - inset, height / 2], [width / 2, height - inset], [inset, height / 2]],
            options,
          )
        : generator.rectangle(inset, inset, w, h, options);
  return generator.toPaths(drawable);
}
