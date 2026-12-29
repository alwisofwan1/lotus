# 0076 — A lead is free while its agents work

- **Status:** Accepted (2026-12-29)
- **Deciders:** maintainer
- **Related:** ADR-0065 (lead is a conversation), ADR-0066 (delegate verify), ADR-0070 (LotusBot)

A lead that delegated sat in `lotus_chat_wait`, one tool call of up to 30 minutes. Its turn ran all that
time, so a message from the user queued, and a steer was read only after the call. Measured on real use:
9 of 28 waits were over 5 minutes, and one steer landed when a 26-minute wait ended.

**Decision.** The lead starts its agents and ends its turn. Lotus wakes it when there is news.

- **Owed.** A child is owed to its lead from `delegate` or `tell` until the lead has its result. The list is
  in the chat store (`chat_owed`), so a restart forgets nothing. A child the user goes on with later owes nothing.
- **Wake.** When the lead is idle and an owed child stopped or asks something, the lead gets one note. Children
  that stop together share it. Once told, `lotus_chat_wait` reads that child as done at once, without the settle time. A question or permission is told once. A running lead hears when its turn ends.
- **Restart.** Children Lotus ran stop with it. Their leads are woken when Lotus opens again, one turn each.
- **A lead may still wait** when its next step needs the answer. A message from the user then ends the wait
  (`userWrote`) and the children go on, so the composer sends at once instead of queueing.
- **LotusBot** keeps its rules: it hears about every turn end of its own children, not about their requests,
  which are cards.
- **The team line** at the top of the composer says who works, who needs the user and who finished. It is
  there only while somebody works. Stop there ends one agent with its verifier, and the lead hears it.

**Cost.** Each wake is a turn of the lead. In a chat that asks before every tool, the lead's
`lotus_chat_wait` in that turn asks too.
