import type { ReactNode } from "react";
import { boundsOf, inkOf, labelInkOf, resolveArrows, shapesBounds, type BoardShape, type Rect } from "../../services/board-agent/board-shapes";

const TEXT_LINE = 1.4;

/** One shape as SVG. `mini` draws words as bars: at thumbnail size letters are noise. */
function Shape({ shape, mini }: { shape: BoardShape; mini: boolean }) {
  const { k, x, y, w, h, text } = shape;
  // A page draws itself in its frame; small, it is a sheet of paper.
  if (k === "page") {
    return mini ? <><rect className="board-ink-page" x={x} y={y} width={w} height={h} rx={w * 0.03} />{[0.12, 0.3, 0.48].map((at) => <rect key={at} className="board-ink-page-line" x={x + w * 0.12} y={y + h * at} width={w * (at === 0.12 ? 0.4 : 0.76)} height={h * 0.07} rx={h * 0.02} />)}</> : null;
  }
  const px = shape.size ?? 14;
  const ink = { stroke: inkOf(shape), ...(shape.dash ? { strokeDasharray: "6 5" } : {}) };
  if (k === "text") {
    const lines = (text ?? "").split("\n");
    return (
      <>
        {lines.map((line, i) => mini
          ? <rect key={i} className="board-ink-word" x={x} y={y + (i * TEXT_LINE + 0.35) * px} width={Math.max(8, line.length * px * 0.5)} height={px * 0.62} rx={px * 0.25} style={{ fill: inkOf(shape) }} />
          : <text key={i} x={x} y={y + (i * TEXT_LINE + 1.02) * px} fontSize={px} style={{ fill: inkOf(shape) }}>{line}</text>)}
      </>
    );
  }
  let outline: ReactNode;
  if (shape.points) {
    outline = <polyline className="board-ink-line" points={shape.points.map(([px1, py1]) => `${x + px1 * w},${y + py1 * h}`).join(" ")} style={ink} />;
  } else if (k === "line" || k === "arrow") {
    const angle = Math.atan2(h, w);
    const head = (turn: number) => `L${x + w - 10 * Math.cos(angle + turn)},${y + h - 10 * Math.sin(angle + turn)}`;
    outline = (
      <>
        <path className="board-ink-line" d={`M${x},${y}L${x + w},${y + h}`} style={ink} />
        {k === "arrow" ? <path className="board-ink-line" d={`M${x + w},${y + h}${head(0.5)}M${x + w},${y + h}${head(-0.5)}`} style={{ stroke: ink.stroke }} /> : null}
      </>
    );
  } else {
    const fill = { ...ink, fill: shape.fill ? inkOf(shape) : "none", fillOpacity: shape.fill === "soft" ? 0.12 : 1 };
    outline = k === "ellipse" ? <ellipse className="board-ink-line" cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} style={fill} />
      : k === "diamond" ? <polygon className="board-ink-line" points={`${x + w / 2},${y} ${x + w},${y + h / 2} ${x + w / 2},${y + h} ${x},${y + h / 2}`} style={fill} />
        : <rect className="board-ink-line" x={x} y={y} width={w} height={h} rx={3} style={fill} />;
  }
  if (!text || mini) return outline;
  const lines = text.split("\n");
  return (
    <>
      {outline}
      {lines.map((line, i) => (
        <text key={i} x={x + w / 2} y={y + h / 2 + (i - lines.length / 2 + 0.75) * px * TEXT_LINE} fontSize={px} textAnchor="middle" style={{ fill: labelInkOf(shape) }}>{line}</text>
      ))}
    </>
  );
}

/** The shapes as SVG children, in their own coordinates. */
export function BoardInk({ shapes, mini = false }: { shapes: readonly BoardShape[]; mini?: boolean }) {
  return <>{resolveArrows(shapes).map((shape, i) => <Shape key={i} shape={shape} mini={mini} />)}</>;
}

/** A drawing as a small picture. `frame` is its full size when that is known before all of it is drawn. */
export function BoardPicture({ shapes, frame }: { shapes: readonly BoardShape[]; frame?: Rect | null }) {
  const own = shapesBounds(shapes);
  const box = boundsOf([...(frame ? [frame] : []), ...(own ? [own] : [])]) ?? { x: 0, y: 0, w: 320, h: 208 };
  const pad = Math.max(box.w, box.h) * 0.09 + 6;
  return (
    <svg className="board-picture" viewBox={`${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`} aria-hidden="true">
      <BoardInk shapes={shapes} mini />
    </svg>
  );
}
