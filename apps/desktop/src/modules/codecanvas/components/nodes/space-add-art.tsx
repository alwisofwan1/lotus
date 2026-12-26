/**
 * The small line drawings on the Space "Add" panel tiles: each shows what the tile makes. Strokes are the
 * theme ink (`s`), a faint fill (`f`) and one stroke in the theme's signature colour (`a`), so a drawing
 * follows every canvas theme with no colour of its own. Styled in styles/canvas/canvas-frame-node.css.
 */
import type { SpaceSpawnKind } from "./frame-actions-context";

const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 66 46" aria-hidden="true" focusable="false">
    {children}
  </svg>
);

function TerminalArt() {
  return (
    <Svg>
      <rect className="f" x="6" y="5" width="54" height="36" rx="8" />
      <rect className="s" x="6" y="5" width="54" height="36" rx="8" />
      <path className="s s--soft" d="M6 14h54" />
      <circle className="af" cx="12.5" cy="9.5" r="1.6" />
      <circle className="dot" cx="18" cy="9.5" r="1.6" />
      <circle className="dot" cx="23.5" cy="9.5" r="1.6" />
      <path className="a" d="M14 22l5 4-5 4" />
      <path className="s" d="M23 31h10" />
    </Svg>
  );
}

const BUBBLE = "M14 6h38a9 9 0 0 1 9 9v10a9 9 0 0 1-9 9H28l-9 7v-7h-5a9 9 0 0 1-9-9V15a9 9 0 0 1 9-9z";

function AgentArt() {
  return (
    <Svg>
      <path className="f" d={BUBBLE} />
      <path className="s" d={BUBBLE} />
      <path className="a" d="M33 12l2 5.5 5.5 2-5.5 2L33 27l-2-5.5-5.5-2 5.5-2z" />
    </Svg>
  );
}

const PAGE = "M20 3h20l8 8v30a2 2 0 0 1-2 2H20a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z";

function NoteArt() {
  return (
    <Svg>
      <path className="f" d={PAGE} />
      <path className="s" d={PAGE} />
      <path className="s" d="M40 3v8h8" />
      <path className="s s--soft" d="M24 18h18M24 24h14M24 30h17" />
      <path className="a" d="M24 36h8" />
    </Svg>
  );
}

function BrowserArt() {
  return (
    <Svg>
      <rect className="f" x="3" y="11" width="60" height="24" rx="9" />
      <rect className="s s--bold" x="3" y="11" width="60" height="24" rx="9" />
      <text className="t" x="10" y="26.5">
        https://
      </text>
      <path className="a" d="M55 17v12" />
    </Svg>
  );
}

function ContextArt() {
  return (
    <Svg>
      <rect className="s s--faint" x="23" y="3" width="28" height="22" rx="5" />
      <rect className="f" x="19" y="9" width="28" height="24" rx="5" />
      <rect className="s s--soft" x="19" y="9" width="28" height="24" rx="5" />
      <rect className="f" x="15" y="16" width="30" height="26" rx="6" />
      <rect className="s" x="15" y="16" width="30" height="26" rx="6" />
      <path className="a" d="M21 25h14" />
      <path className="s s--soft" d="M21 31h18M21 36h10" />
    </Svg>
  );
}

function BoardArt() {
  return (
    <Svg>
      <rect className="f" x="6" y="5" width="54" height="36" rx="8" />
      <rect className="s" x="6" y="5" width="54" height="36" rx="8" />
      <rect className="s s--soft" x="38" y="12" width="14" height="11" rx="2.5" />
      <path className="a" d="M14 31c4-13 9-13 10-5s5 8 9 2 7-2 10 3" />
    </Svg>
  );
}

export const SPACE_ADD_ART: Record<SpaceSpawnKind, () => React.JSX.Element> = {
  terminal: TerminalArt,
  agent: AgentArt,
  note: NoteArt,
  browser: BrowserArt,
  context: ContextArt,
  board: BoardArt,
};
