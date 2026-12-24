# 0074 — The user teaches a way of working once, and only their click saves it

- **Status:** Accepted (2026-12-24)
- **Deciders:** maintainer
- **Related:** ADR-0070 (Soul and approval gate), ADR-0072 (stories and errands)

The user explained the same steps ("check CI, try staging, tell Andi, deploy") again and again. An agent
should take them once, show what it understood, and follow them later, in any chat and with any model.

**Decision.** A **Recipe** is a title, the words that start it, and 1 to 20 steps. Each step may wait for
the user. The rules are in `crates/lotus-automation/src/recipe/`, the state in the `recipes` table.

- **An agent only drafts.** `lotus_recipe_propose` stores a draft and returns at once. The chat reads the id
  from the answer and draws the live draft, which the user can correct. There is no tool that saves.
- **The click saves what was on the screen.** The save carries the words themselves, not the draft's id
  alone, so a draft that changed meanwhile is never saved unseen. Characters that draw as nothing (control,
  zero-width, direction, tag) are taken out, because the user could not have read them.
- **A risky step waits by itself.** Agents forget to mark them, so Lotus turns the wait on in a draft for a
  step that sends, publishes, deletes or pays (`recipe/wait.rs`, a list of words). It is a first guess: the
  user can turn it off on the card, and a later change of the recipe leaves that choice alone.
- **Where the steps come from is shown.** The card warns when the agent says the steps are another person's
  (`from`), and when that turn had read text from outside Lotus (`outside`, set by Lotus itself).
- **An offer is made once.** An agent may offer a recipe by itself (`offer`). A no is remembered.
- **A change is a draft too.** It names the saved one, marks the steps that are new, and replaces it on Save.
- **A saved recipe is also a skill.** Lotus writes `SKILL.md` for Claude (`~/.claude/skills`) and Codex
  (`~/.agents/skills`), and again on each start. It touches a folder only when the file in it carries this
  recipe's mark, so the user's own skills are safe. Forgetting removes the file; it can be brought back.
- **A use is a run.** `lotus_recipe_start` and `lotus_recipe_step` keep where it is (`recipe_runs`). The chat
  draws the steps live, once, in the last turn that went on with them. At a step that waits, the button sends
  the user's next message. On the day of an errand with the same name, one button starts it.

**A run is a record, not a lock.** The steps that wait are an instruction to the agent. What Lotus enforces
is unchanged: LotusBot's risky tools still show their own approval card (ADR-0070), whatever a recipe says.

**Consequences.** The `lotus_recipe_*` tools exist in chats only, where the card is drawn. In a Code pane or
a Canvas Terminal an agent can follow a recipe through its skill, but shows no live steps, and that use is
not counted.

**Considered.** Letting the agent write the skill file: nobody would see what was saved, and text from a
Slack message could become a lasting instruction. A card that blocks the tool until the click, as for the
Soul: the user may want to read it later, and the agent has nothing to do with the answer.
