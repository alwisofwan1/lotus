"use client";

import { ArrowUp, Check, CircleX, Loader2, Power, Save, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { AgentPreset, Automation, AutomationClient, BuildView } from "../services/automation-api";
import { TEMPLATES } from "../services/templates";
import { useSlackChannelNames } from "../hooks/useSlackChannelNames";
import { Recipe } from "./Recipe";

/**
 * New automation, built by saying it (mockup › 08). Start: one box and the templates. Building:
 * the conversation on the left, the automation's sentence assembling on the right with its checks.
 * It ends on Turn on, or Save keep off — nothing is saved before either, and the agent can do
 * neither. "Open in a pane instead" hands the request to an agent pane, as before.
 */
export function BuildAutomation({
  client,
  presets,
  onClose,
  onSaved,
  onOpenInPane,
}: {
  client: AutomationClient;
  presets: AgentPreset[];
  onClose: () => void;
  /** Saved: on (`turnedOn`) or kept off. */
  onSaved: (automation: Automation, turnedOn: boolean) => void;
  /** Absent: there is nowhere to open an agent pane. */
  onOpenInPane?: (request: string) => Promise<string | null>;
}) {
  const [build, setBuild] = useState<BuildView | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"on" | "off" | null>(null);
  const buildId = useRef<string | null>(null);
  const log = useRef<HTMLOListElement>(null);
  const preview = build?.preview ?? null;
  const channels = useSlackChannelNames(client, Boolean(preview && (preview.triggerKind === "slack" || preview.prompt?.slackChannel)));

  // Closing (or leaving) drops the build: nothing was saved.
  useEffect(
    () => () => {
      if (buildId.current) void client.buildCancel?.(buildId.current).catch(() => undefined);
    },
    [client],
  );

  useEffect(() => {
    log.current?.lastElementChild?.scrollIntoView?.({ block: "nearest" });
  }, [build?.messages.length, pending]);

  const say = async (message: string) => {
    const words = message.trim();
    if (!words || pending) return;
    setError(null);
    setPending(words);
    setText("");
    try {
      const next = buildId.current ? await client.buildSay!(buildId.current, words) : await client.buildStart!(words);
      buildId.current = next.id;
      setBuild(next);
    } catch (e) {
      setError(String(e));
      // Kept, so a failed turn can be sent again as it was.
      setText(words);
    } finally {
      setPending(null);
    }
  };

  const finish = async (turnOn: boolean) => {
    if (!buildId.current) return;
    setError(null);
    setSaving(turnOn ? "on" : "off");
    try {
      const saved = await client.buildFinish!(buildId.current, turnOn);
      buildId.current = null;
      onSaved(saved, turnOn);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(null);
    }
  };

  const composer = (placeholder: string, label: string) => (
    <div className="au-build-box">
      <textarea
        className="au-build-input"
        aria-label={label}
        placeholder={placeholder}
        rows={build ? 2 : 3}
        autoFocus
        value={text}
        disabled={Boolean(pending) || Boolean(saving)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void say(text);
          }
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <button type="button" className="rs-icon-button au-build-send" aria-label="Send" disabled={!text.trim() || Boolean(pending)} onClick={() => void say(text)}>
        <ArrowUp size={15} aria-hidden />
      </button>
    </div>
  );

  if (!build && !pending) {
    return (
      <section className="au-build au-build--start" aria-label="New automation">
        <header className="au-build-head">
          <h1 className="au-build-title">What should happen on its own?</h1>
          <button type="button" className="rs-icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={15} aria-hidden />
          </button>
        </header>
        {composer("Every Monday at 08:00, DM me the PRs I still owe a review…", "Describe an automation")}
        {error ? (
          <p className="au-error" role="alert">
            {error}
          </p>
        ) : null}
        <ul className="au-build-tpls" aria-label="Templates">
          {TEMPLATES.map((t) => (
            <li key={t.id}>
              <button type="button" className="au-build-tpl" onClick={() => void say(t.request)}>
                <span className="au-build-tpl-title">{t.title}</span>
                <span className="au-build-tpl-when">{t.when}</span>
              </button>
            </li>
          ))}
        </ul>
        {onOpenInPane ? (
          <button
            type="button"
            className="au-build-alt"
            disabled={!text.trim()}
            onClick={async () => {
              const why = await onOpenInPane(text).catch((e: unknown) => String(e));
              if (why) setError(why);
              else onClose();
            }}
          >
            Open in an agent pane instead
          </button>
        ) : null}
      </section>
    );
  }

  const checks = build?.checks ?? [];
  const blocked = checks.some((c) => !c.ok);
  const last = build?.messages[build.messages.length - 1];
  const replies = !pending && last?.from === "agent" ? last.replies : [];

  return (
    <section className="au-build" aria-label="New automation">
      <div className="au-build-talk">
        <header className="au-build-head">
          <h1 className="au-build-title">New automation</h1>
          <button type="button" className="rs-icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
            <X size={15} aria-hidden />
          </button>
        </header>
        <ol className="au-build-log" aria-label="Conversation" ref={log}>
          {(build?.messages ?? []).map((m, i) => (
            <li key={i} className="au-build-msg" data-from={m.from}>
              {m.text}
            </li>
          ))}
          {pending ? (
            <>
              <li className="au-build-msg" data-from="user">
                {pending}
              </li>
              <li className="au-build-msg au-build-typing" data-from="agent" aria-label="The agent is answering">
                <Loader2 size={13} className="rs-status--busy" aria-hidden /> Thinking…
              </li>
            </>
          ) : null}
        </ol>
        {replies.length ? (
          <div className="au-build-replies" role="group" aria-label="Quick replies">
            {replies.map((r) => (
              <button key={r} type="button" className="au-build-reply" onClick={() => void say(r)}>
                {r}
              </button>
            ))}
          </div>
        ) : null}
        {error ? (
          <p className="au-error" role="alert">
            {error}
          </p>
        ) : null}
        {composer("Answer, or say what to change…", "Message the agent")}
      </div>

      <aside className="au-build-side" aria-label="The automation">
        <span className="au-build-kicker">The automation</span>
        <h2 className="au-build-name">{preview?.name || "Taking shape…"}</h2>
        {preview ? (
          <Recipe automation={preview} presets={presets} channelName={(id) => channels.get(id) ?? id} />
        ) : (
          <p className="au-recipe au-build-shimmer" aria-label="Not proposed yet">
            <span />
            <span />
            <span />
          </p>
        )}
        {checks.length ? (
          <ul className="au-build-checks" aria-label="Checks">
            {checks.map((c) => (
              <li key={c.label} data-ok={c.ok || undefined}>
                {c.ok ? <Check size={13} aria-hidden /> : <CircleX size={13} aria-hidden />}
                <span className="au-build-check-label">{c.label}</span>
                <span className="au-build-check-detail">{c.detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {build?.problem ? <p className="au-hint">Still being fixed: {build.problem}</p> : null}
        <div className="au-build-acts">
          <button
            type="button"
            className="rs-button rs-button--primary"
            disabled={!preview || blocked || Boolean(pending) || Boolean(saving)}
            title={blocked ? "Fix the checks first" : undefined}
            onClick={() => void finish(true)}
          >
            <Power size={13} aria-hidden />
            {saving === "on" ? "Turning on…" : "Turn on"}
          </button>
          <button type="button" className="rs-button rs-button--ghost" disabled={!preview || Boolean(pending) || Boolean(saving)} onClick={() => void finish(false)}>
            <Save size={13} aria-hidden />
            {saving === "off" ? "Saving…" : "Save, keep off"}
          </button>
        </div>
        <p className="au-hint">Nothing is saved, and nothing runs, until you press one of these.</p>
      </aside>
    </section>
  );
}
