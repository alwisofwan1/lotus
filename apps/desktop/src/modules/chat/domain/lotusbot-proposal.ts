// LotusBot proposes a Soul or About you change (#389, mockups/lotusbot-proposal.html). Pure: the
// lines the card shows, and what Keep current sends back.

/** Sent with Keep current when the user typed no note. */
export const PROPOSAL_KEPT = "The user kept the current text.";

export type ProposalLine = { sign: " " | "+" | "-"; text: string } | { sign: "gap"; count: number };

/**
 * The changed lines between `before` and `after`, with `context` unchanged lines around each
 * change; longer unchanged runs fold into one gap. Files are at most 4 KB, so a plain LCS table is fine.
 */
export function proposalLines(before: string, after: string, context = 1): ProposalLine[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const all: Array<{ sign: " " | "+" | "-"; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      all.push({ sign: " ", text: a[i++] });
      j++;
    } else if (i < a.length && (j >= b.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
      // On a tie the old line goes first, so a replaced line reads − then +.
      all.push({ sign: "-", text: a[i++] });
    } else {
      all.push({ sign: "+", text: b[j++] });
    }
  }
  const near = all.map((_, k) => all.slice(Math.max(0, k - context), k + context + 1).some((l) => l.sign !== " "));
  const out: ProposalLine[] = [];
  all.forEach((line, k) => {
    if (near[k]) return void out.push(line);
    const last = out.at(-1);
    if (last?.sign === "gap") last.count++;
    else out.push({ sign: "gap", count: 1 });
  });
  return out;
}

/** How many lines were added and removed, for the card's bar. */
export function proposalCounts(lines: ProposalLine[]): { added: number; removed: number } {
  return {
    added: lines.filter((l) => l.sign === "+").length,
    removed: lines.filter((l) => l.sign === "-").length,
  };
}
