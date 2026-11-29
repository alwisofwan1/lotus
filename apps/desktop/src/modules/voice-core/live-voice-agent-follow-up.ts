"use client";
/**
 * Live Voice follows up on the work it handed out: when an agent the voice sent work to this
 * session finishes its turn, the voice reads the result and tells the user, unasked. Agent-done
 * callouts are held while Live Voice owns the speaker, so without this the user had to ask.
 *
 * Code and Canvas learn about a finished turn in different places (pane unread vs the stop-hook
 * callouts) and their voice lives elsewhere again, so the turn end travels through this one bus.
 */
import { useCallback, useEffect, useRef } from "react";
import { getAssistantSettings } from "./assistant/assistant-settings";

/** An agent as each surface knows it: Code by pane id, Canvas by name. Either one matches. */
export interface FollowedAgent {
  id?: string;
  name?: string;
}

type TurnEndListener = (agent: FollowedAgent) => void;
const listeners = new Set<TurnEndListener>();

const keysOf = ({ id, name }: FollowedAgent) => [id && `id:${id}`, name?.trim() && `name:${name.trim().toLowerCase()}`].filter((key): key is string => Boolean(key));

/** An agent finished a turn. Called by whichever surface watches agents. */
export function reportAgentTurnEnd(agent: FollowedAgent): void {
  if (keysOf(agent).length === 0) return;
  for (const listener of listeners) listener(agent);
}

/** What the voice model is told when `name` finishes. With results not read aloud, only that it is done. */
export function agentDoneSay(name: string): string {
  if (getAssistantSettings().readback === "off") {
    return `Tell the user in one short sentence, in their language, that ${name} has finished. Do not read its output unless they ask.`;
  }
  return `${name} has finished the work you sent it. Call read_agent_output with target "${name}", then tell the user the result in two or three short sentences, in their language.`;
}

/**
 * For one Live Voice surface. `noteSent` after work reached an agent; when that agent's turn ends
 * while the session is active, a strip line is added and the voice speaks up. Once per send.
 */
export function useLiveVoiceAgentFollowUp({
  active,
  say,
  note,
}: {
  active: boolean;
  say: (text: string) => void;
  note: (text: string, ok: boolean) => void;
}): { noteSent: (agent: FollowedAgent) => void } {
  /** Each waiting agent under all its keys, so a turn end by id or by name finds it. */
  const waiting = useRef(new Map<string, string>());
  const latest = useRef({ active, say, note });
  useEffect(() => {
    latest.current = { active, say, note };
  });
  // A new session starts with nothing outstanding.
  useEffect(() => {
    if (!active) waiting.current.clear();
  }, [active]);
  useEffect(() => {
    const onEnd: TurnEndListener = (agent) => {
      if (!latest.current.active) return;
      const name = keysOf(agent).map((key) => waiting.current.get(key)).find(Boolean);
      if (!name) return;
      for (const [key, value] of waiting.current) if (value === name) waiting.current.delete(key);
      latest.current.note(`${name} is done`, true);
      latest.current.say(agentDoneSay(name));
    };
    listeners.add(onEnd);
    return () => {
      listeners.delete(onEnd);
    };
  }, []);
  const noteSent = useCallback((agent: FollowedAgent) => {
    const name = agent.name?.trim();
    if (!name) return;
    for (const key of keysOf(agent)) waiting.current.set(key, name);
  }, []);
  return { noteSent };
}
