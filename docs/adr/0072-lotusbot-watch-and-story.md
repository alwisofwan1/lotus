# 0072 — LotusBot watches places through sources, and tells a story made of blocks

- **Status:** Accepted (2026-12-23)
- **Deciders:** maintainer
- **Related:** ADR-0038 (Automations), ADR-0070 (Soul and approval gate)

LotusBot answered only when asked. It should also tell the user when a message needs them, starting
with Slack, without a second voice beside the review Automation, and in a form that can grow.

**Decision.** Five parts, each replaceable alone (`crates/lotus-automation/src/watch/`):

- **`WatchSource`** finds, judges and acts in one place. Slack is the first. A new place is one
  implementation registered in `WatchHost::new`, plus its switches in Settings.
- **`Watcher`** runs fixed rules on a one-minute clock. A run, and so a model call, starts only when
  something new is for the user. A source that fails does not take messages from the others, and the
  cursor moves only when every source worked.
- **`StoryWriter`** makes one sealed model call with a JSON schema. `compile()` checks the answer and
  never loses a message; when the call fails, plain words are posted.
- **`Story` v1** is data: parts of text with optional blocks (`deadline`, `reply`, `slots`, `task`,
  `cheer`). The model picks from the list and never writes markup. The UI draws each block from a
  registry (`src/modules/chat/ui/story/blocks/registry.tsx`). A block a build does not know is
  dropped and its words stay. `tests/fixtures/story.json` is read by both the Rust and the zod tests.
- **`StoryDesk`** carries out a click. The page sends only the run, the message key and the act; Rust
  looks up where it goes in the stored run. Each act works once, also after a restart.

**Rules for what is told.** Mentions and one-to-one DMs; a group DM only with a mention. Bots are left
out. A burst waits for 45 quiet seconds, four minutes at most. A message the user already answered is
dropped. When nothing needs the user, nothing is posted. When a review Automation claims a Slack
message (`slack_review_claim`), LotusBot leaves it alone.

**Reminders.** A told message can be told again later. `Reminders` (`watch/reminder.rs`) is the clock;
the `reminders` table holds one time per message of a story.

- An answer that promises a later time (`Choice.at_ms`, at least five minutes ahead) sets the reminder by
  itself when it is sent. The user sees it at once and can change or cancel it. They can also pick a time
  on any message. An answer without a time ends an earlier reminder.
- A due reminder is a run of the same action, so its story has the same tools, desk and slip. It calls no
  model: the first story already holds what is needed (`FollowUp`: what the user would do, how it may turn
  out, an apology), and fixed words go around it. Reminders due together are one story.
- Before it tells, it asks the source whether the user wrote in that talk since (`wrote_since`). If so it
  stays quiet, and the first story says so. The first five minutes do not count: that is still the same
  talk. A source that does not answer delays a reminder for two minutes and never loses it.
- When Lotus was not running at that time, the reminder comes at the next start and says that it is late.
- A reminder comes even when the watch was switched off since. No reminder sends anything to anyone.

**The slip in the corner.** A browser page is a native view that the OS draws above the app. The slip
makes it give way (`data-covers-browser`), but only for 12 seconds, so a page the user works in is not
a still picture for long. It comes back when no browser is in its place.

**Consequences.** Nothing is sent without a click, so the approval gate of ADR-0070 is unchanged: the
click is the approval. The watch reads with the user's own Slack token and needs `search:read`.

**Considered.** Letting the model write HTML or a component tree: it can break the page, cannot be
tested, and a message's text could steer it. A push connection instead of a search each minute: it
needs a bot in every channel and never sees the user's DMs.
