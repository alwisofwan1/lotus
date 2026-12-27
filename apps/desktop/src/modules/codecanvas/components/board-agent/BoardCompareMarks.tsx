"use client";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import type { Box, Difference } from "../../services/board-agent/board-compare";
import { boardCompareStore } from "../../services/board-agent/board-compare-store";

/** Room between a part and its outline. */
const PAD = 4;
/** What the note under a part needs, in screen pixels. */
const NOTE = 124;
const NOTE_GUESS = 164;

interface Spot { box: Box; of: number[] }
/** One outline for each place: two differences of one button share it. */
function spotsOf(differences: readonly Difference[], h: number): Spot[] {
  const spots = new Map<string, Spot>();
  differences.forEach((it, i) => it.places.forEach((box) => {
    if (box[1] > h - 2 || box[1] + box[3] < 2) return;
    const key = box.map(Math.round).join();
    const spot = spots.get(key);
    if (spot) spot.of.push(i);
    else spots.set(key, { box, of: [i] });
  }));
  return [...spots.values()];
}

const hole = ([x, y, w, h]: Box) => {
  const [l, t, r, b, c] = [x - PAD, y - PAD, x + w + PAD, y + h + PAD, 8];
  return `M${l + c} ${t}H${r - c}Q${r} ${t} ${r} ${t + c}V${b - c}Q${r} ${b} ${r - c} ${b}H${l + c}Q${l} ${b} ${l} ${b - c}V${t + c}Q${l} ${t} ${l + c} ${t}Z`;
};

const sentence = (says: string) => `${says[0].toUpperCase()}${says.slice(1)}.`;

function Value({ name, value }: { name: string; value: string }) {
  return <div><dt>{name}</dt><dd title={value}>{value.startsWith("#") ? <i style={{ background: value }} /> : null}<span>{value}</span></dd></div>;
}

/** The places that are not the same, on the real page. The numbers are those of the card, which count on from `from`. */
export function BoardCompareMarks({ differences, from, pick, onAsk, w, h, zoom }: { onAsk: () => void; from: number; differences: readonly Difference[]; pick: number | null; w: number; h: number; zoom: number }) {
  const spots = spotsOf(differences, h);
  const it = pick === null ? undefined : differences[pick];
  const lit = pick === null ? spots : spots.filter((spot) => spot.of.includes(pick));
  const step = (by: number) => boardCompareStore.pick((pick! + by + differences.length) % differences.length);
  const unzoom = 1 / zoom;

  // Under the part, else over it, else at the bottom of the page.
  const box = lit[0]?.box;
  const under = box ? box[1] + box[3] + PAD + 10 * unzoom : h;
  const over = box ? box[1] - PAD - 14 * unzoom : 0;
  const room = (it?.guess ? NOTE_GUESS : NOTE) * unzoom;
  const place = under + room <= h ? { top: under } : box && over - room >= 0 ? { bottom: h - over } : { bottom: 12 * unzoom };

  return (
    <>
      {it && box ? <svg className="board-compare-veil" width={w} height={h} aria-hidden="true"><path fillRule="evenodd" d={`M0 0H${w}V${h}H0Z${lit.map((spot) => hole(spot.box)).join("")}`} /></svg> : null}
      {lit.map(({ box: [x, y, width, height], of }) => (
        <div key={`${of.join()} ${x} ${y}`} className="board-compare-spot" data-lost={of.every((i) => differences[i].lost || (differences[i].guess && !differences[i].asked)) || undefined} style={{ left: x - PAD, top: y - PAD, width: width + 2 * PAD, height: height + 2 * PAD, borderWidth: 2 * unzoom }} onClick={() => boardCompareStore.pick(of[0])}>
          <span style={{ transform: `scale(${unzoom})` }}>
            {of.map((i) => <button key={i} type="button" aria-pressed={i === pick} aria-label={`${from + i}. ${differences[i].what} ${differences[i].says}`} onClick={(event) => { event.stopPropagation(); boardCompareStore.pick(i === pick ? null : i); }}>{from + i}</button>)}
          </span>
        </div>
      ))}
      {it ? (
        <div className="board-compare-note" data-up={"bottom" in place || undefined} role="group" aria-label={it.what} style={{ ...place, transform: `translateX(-50%) scale(${unzoom})` }}>
          <header>
            <b title={it.what}>{it.what}</b>
            {differences.length > 1 ? <>
              <span>{`${pick! + 1} of ${differences.length}`}</span>
              <button type="button" aria-label="Previous difference" onClick={() => step(-1)}><ChevronLeft size={15} /></button>
              <button type="button" aria-label="Next difference" onClick={() => step(1)}><ChevronRight size={15} /></button>
            </> : null}
          </header>
          <div aria-live="polite">
            {it.is && it.should ? <dl><Value name="Your code" value={it.is} /><Value name="Design" value={it.should} /></dl> : <p>{it.why ? <><b>{sentence(it.says.replace(/^is /, ""))}</b> {it.why}</> : sentence(it.says)}</p>}
            {it.guess ? <button type="button" data-ask aria-pressed={it.asked === true} onClick={onAsk}>{it.asked ? <><Check size={14} strokeWidth={2.6} aria-hidden="true" />Goes with Fix all</> : "Add to Fix all"}</button> : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
