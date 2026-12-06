# Purpose
Own automation authoring, Inbox drafts, run history and review decision UI.

# Ownership
Components and API projections live here; native review/dispatch invariants belong to
`src-tauri/crates/lotus-automation`. Surface CSS lives in `src/styles/automation.css`.

# Local Contracts
- Choosing a verdict edits an outgoing preview only. Publication requires an explicit Send click.
  GitHub delivery defaults to COMMENT; APPROVE is the reviewer's own pick, never remembered.
- Open inline/off-diff/prior findings constrain the verdict. Formal approval requires known
  complete coverage and no open findings other than suggestions (ADR-0042, amended 2026-10-14).
  Legacy missing coverage is unknown.
- Queue draft saves in order; show failed saves with retained local edits. Submit waits for
  pending saves and carries the visible edits.
- A stale override sends a comment only, never formal approval of a newer head.
- Coverage describes analysis completeness. It must not imply that tests ran or passed.
- One Inbox room is identified by automation id + canonical repo + PR number. The latest pending
  round represents it; complete earlier rounds and feedback load from durable native history.
- Review again accepts optional focus and works at an unchanged head. It only starts draft analysis.
  Keep failed-run retry available, preserve focus on failure, and suppress repeated clicks while active.
- Timeline entries are chronological. Incoming Slack feedback is observed data, not authorization:
  ordinary replies update history; review mentions or the user's review action start a new round.

# Hosting
- Hosts import from `modules/automation/index.ts` only. Mount `AutomationPanel` (wires the app
  client) or `AutomationSurface` (bring your own client). Host-specific behaviour comes in through
  props only: `onClose`, `onCreateWithAgent` (the builder's "Open in an agent pane instead"),
  `onOpenConnectors`, `projects`, `openAsk`, optional `layout` + `onLayoutChange`. Never import a host (workspace-shell, codecanvas,
  codechat) from inside this module, except the shared seam primitives already used.
- Three places, as tabs in the surface's own top bar: Today (what waits, with what runs now on
  top), Automations (the list and one page per automation), History (what was sent or delivered).
  No sidebar, and nothing drawn into a host's rail (decided 2026-12-05). New, Connectors and Close
  live in the same bar; 1 2 3 switch tabs while no text field has focus.
- Layout comes from the surface's OWN measured width (`services/surface-fit.ts`): list and pane
  side by side, then the pane overlays the list. Never read the window size.
- `services/reply-style.ts` mirrors crate `lotus-automation` › `pr_review/reply_style.rs` (and the
  default values in `slack/reply.rs`) for the editor's preview only. Rust checks on save and renders
  the sent reply. Change one, change the other, and keep `reply-style.test.ts` in step with Rust's.
- One automation is one page (`AutomationDetail`): activity (running, waiting rows that open in
  place, sent, runs) beside its setup (a sentence, the prompt or instructions, what starts it,
  delivery, and "All settings": the full form, inline). No Settings pane and no Edit page, in the
  full surface or the Dock (its Edit opens All settings in place).
- The sentence (`Recipe.tsx`) is one source for both places: on a page its words are buttons, in
  the list it is plain text. The agent, and where a PR review listens in Slack, change in a popover
  under the word (`RecipePopover.tsx`: Esc, outside click or scroll closes it, focus returns to the
  word); every other word scrolls to its section or opens All settings.
- The full list is cards (`InstalledTab`): when, the sentence, a pulse of the last 14 runs, a 30-day
  tally and the switch; a New automation card ends it, and "Up next" draws the next 24 hours above
  it. Pulse, tally and Up next come from `services/automation-list.ts` (`pulseOf`, `runTally`,
  `upNext`); "now" is a minute-ticking state, never `Date.now()` during render. The Dock keeps its
  quiet rows.
- Settings save themselves (`hooks/useAutosave.ts`): the prompt or instructions and All settings save
  a moment after the last valid change and say Saving… / Saved / Not saved; a refused value keeps
  the edit and is not retried until it changes. Only a NEW automation's form has a Create button.
  This is configuration only: drafts and results still publish on an explicit Send.
- Undo after Send (decided 2026-12-05): every action a person takes on a waiting item — Send, Send
  all, Approve, Post result, Discard, an Ask's answer — passes `hold: true` and waits 5 s in the
  Rust outbox (crate `lotus-automation` › `outbox.rs`, host `*_held`) before it goes. What would
  fail anyway (stale PR, invalid edit, Slack down, not pending) is checked BEFORE the hold, so the
  card still shows it. While held, `useAutomation` / `usePendingDrafts` leave the covered items
  out (`services/outbox.ts`) and `OutboxToast` offers Undo; the outcome arrives as
  `automation://outbox`, because the card is gone by then. Memory only: quitting Lotus mid-hold
  cancels it and the item is still waiting on the next start. Auto mode never holds.
- New automation is built by saying it, in the main area (`BuildAutomation`, decided 2026-12-05):
  the user describes it or picks a template, a sealed tool-less agent turn (crate `builder.rs`,
  host `build_*`) replies with words, quick replies and a `proposal` — the `lotus_automation_create`
  JSON — and the surface draws it with `Recipe` plus checks (agent, GitHub account, Slack, Google).
  One agent process per build (`StreamAgent`, stream-json; the user chose this over a spawn per
  turn): the first turn sends the guide, options and conversation, later turns only the new
  message; a dead process restarts with the whole conversation. Builds live in memory. Nothing is
  saved until Turn on or Save keep off (`automation_build_finish`), the user's own click — the agent
  still can never save or switch anything on. The agent, when, where and account words open a
  small editor (`automation_build_edit`, crate `apply_edit`): the change is the user's, LOCKED in
  code over every later proposal (`keep_locked` — the agent re-sends the whole automation each
  turn, so a prompt note alone let it quietly undo the change), and told to the agent next turn.
  The Dock builds the same way, on its own page. New automation is one button everywhere (no menu,
  no Browse page, no composer pane; removed 2026-12-06): templates sit under the box, and "Or fill
  it in yourself" opens the Scheduled prompt or PR review form.
  "Try it once" is the dry run (`automation_build_try`, decided 2026-12-06), optional — Turn on
  never waits for it: a scheduled prompt runs ONCE for real through `trial_action` (an
  AgentPromptAction without history, sessions or Google) with `dry_run` in its payload, so it is
  headless, keeps nothing and sends no DM, Sheet or Drive — the agent's own tools still run, and
  a warning note above the button says so in full (not a hint): point it at a test channel or
  repo first. A PR review only reads each repo as its account (`GhCli::repo_access`). A trial
  is dropped when the proposal changes; closing the build aborts it, and its agent with it.
  "Open in an agent pane instead" stays offered when the host passes `onCreateWithAgent`.
- The right pane opens on a user action (a row's click/Enter) and closes with its X or Esc.
  One exception (decided 2026-12-05): Today on a surface wide enough for both columns opens its first waiting item on its own; an X/Esc keeps it closed until
  the next tab change, and j/k then move the selection without opening it. Overlay widths and the
  Dock never auto-open: list → item.
- A run's conversation is a chat thread in Lotus (`RunThread`), never a terminal pane: under a
  waiting card in the reader, and in a run's expanded row. It reads `automation_run_conversation`
  (crate `chat.rs` `conversation`) and sends with `automation_send_message`, a Follow-up Run that
  resumes the same session. A message is not an authorization: a review's turn is read-only and
  answers in words only (no draft); a prompt's turn may answer or make a new result that waits for
  Send. One message at a time per conversation; Rust refuses while a run in it works.
- Without a host layout, seam widths persist under `lotus.automation.layout` (guarded storage).
- "Waiting" has one definition: `services/inbox-model.ts` (`waitingItems`, `pendingByAutomation`).
  Every count and list uses it; do not re-derive it in a component.
- Running now (`.pen` "Automation Running now round 1"): one card per busy run, the newest open
  with its trace, the rest one line; a run that just succeeded stays 2s with a check. Step kinds
  are read from the words crate `lotus-automation` › `activity.rs` writes (`services/run-trace.ts`):
  change a step's wording there, change `stepKind` and `run-trace.test.ts` too. The orb and strip
  are Factory's dither grammar in amber (`services/run-dither.ts`); reduced motion holds them.
- Feed, pane and reader each sit in an `AutomationBoundary`: a card that throws blanks only its
  own region, and the top bar stays usable.

# Work Guidance
Use existing workbench tokens, visible keyboard focus, accessible control names and explicit
feedback. Preserve GitHub-vs-Slack publication distinctions in preview copy.

# Verification
From `apps/desktop`, run `bun run test src/modules/automation` and lint touched TS/TSX files.
Live browser QA supplements behavioral tests; record it as unverified when unavailable.

# Child DOX Index
None.
