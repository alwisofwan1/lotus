"use client";

import { ArrowUp, Check, CircleX, FlaskConical, Loader2, Power, Save, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { AgentPreset, Automation, AutomationClient, BuildChange, BuildTrial, BuildView, GhAccount } from "../services/automation-api";
import { splitSimpleCron } from "../services/format";
import { TEMPLATES } from "../services/templates";
import { useSlackChannelNames } from "../hooks/useSlackChannelNames";
import { AgentField } from "./AgentField";
import { DAYS } from "./AutomationForms";
import { Recipe, type RecipeTarget, type RecipeWord } from "./Recipe";
import { RecipePopover } from "./RecipePopover";

/** Words the user may change in the sentence themselves; the rest are said to the agent. */
const EDITABLE: ReadonlySet<RecipeWord> = new Set(["agent", "when", "where", "account"]);

/**
 * New automation, built by saying it (mockup › 08). Start: one box and the templates. Building:
 * the conversation on the left, the automation's sentence assembling on the right with its checks.
 * It ends on Turn on, or Save keep off — nothing is saved before either, and the agent can do
 * neither. "Open in a pane instead" hands the request to an agent pane, as before. The agent, when,
 * where and account words open a small editor: the change is the user's own, kept over whatever the
 * agent proposes next, and told to it on its next turn.
 */
export function BuildAutomation({
  client,
  presets,
  accounts = [],
  onClose,
  onSaved,
  onOpenInPane,
  onManual,
}: {
  client: AutomationClient;
  presets: AgentPreset[];
  /** GitHub accounts a review may comment as. */
  accounts?: GhAccount[];
  onClose: () => void;
  /** Saved: on (`turnedOn`) or kept off. */
  onSaved: (automation: Automation, turnedOn: boolean) => void;
  /** Absent: there is nowhere to open an agent pane. */
  onOpenInPane?: (request: string) => Promise<string | null>;
  /** The forms, for building it by hand without an agent. */
  onManual?: (kind: "agent_prompt" | "pr_review") => void;
}) {
  const [build, setBuild] = useState<BuildView | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<"on" | "off" | null>(null);
  const [pop, setPop] = useState<{ word: RecipeWord; anchor: HTMLElement } | null>(null);
  const [popError, setPopError] = useState<string | null>(null);
  const [trying, setTrying] = useState(false);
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

  const edit = async (change: BuildChange) => {
    if (!buildId.current || !client.buildEdit) return;
    setPopError(null);
    try {
      setBuild(await client.buildEdit(buildId.current, change));
      setPop(null);
    } catch (e) {
      setPopError(String(e));
    }
  };

  // Long (a real run of a scheduled prompt): the conversation stays usable meanwhile.
  const tryOnce = async () => {
    if (!buildId.current || !client.buildTry || trying) return;
    setError(null);
    setTrying(true);
    try {
      setBuild(await client.buildTry(buildId.current));
    } catch (e) {
      setError(String(e));
    } finally {
      setTrying(false);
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
        {onManual ? (
          <p className="au-build-manual">
            Or fill it in yourself:{" "}
            <button type="button" className="au-build-alt" onClick={() => onManual("agent_prompt")}>
              Scheduled prompt
            </button>
            {" · "}
            <button type="button" className="au-build-alt" onClick={() => onManual("pr_review")}>
              PR review
            </button>
          </p>
        ) : null}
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
          <Recipe
            automation={preview}
            presets={presets}
            channelName={(id) => channels.get(id) ?? id}
            onJump={client.buildEdit ? (_target, anchor, word) => setPop({ word, anchor }) : undefined}
            editable={(word) => EDITABLE.has(word) && !pending && !saving}
            inPlace={() => true}
            opened={pop ? (pop.anchor.dataset.target as RecipeTarget) : null}
          />
        ) : (
          <p className="au-recipe au-build-shimmer" aria-label="Not proposed yet">
            <span />
            <span />
            <span />
          </p>
        )}
        {pop && preview && !pending ? (
          <RecipePopover
            anchor={pop.anchor}
            label={pop.anchor.getAttribute("aria-label") ?? "Change"}
            onClose={() => {
              setPop(null);
              setPopError(null);
            }}
          >
            <WordEditor word={pop.word} build={build!} preview={preview} presets={presets} accounts={accounts} onChange={edit} />
            {popError ? (
              <p className="au-error" role="alert">
                {popError}
              </p>
            ) : null}
          </RecipePopover>
        ) : null}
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
        {preview && client.buildTry ? (
          <Trial
            trial={build?.trial ?? null}
            trying={trying || Boolean(build?.trying)}
            prompt={preview.actionKind === "agent_prompt"}
            disabled={Boolean(pending) || Boolean(saving)}
            onTry={() => void tryOnce()}
          />
        ) : null}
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

/** The editor under one word of the builder's sentence; each pick is one change. */
function WordEditor({
  word,
  build,
  preview,
  presets,
  accounts,
  onChange,
}: {
  word: RecipeWord;
  build: BuildView;
  preview: Automation;
  presets: AgentPreset[];
  accounts: GhAccount[];
  onChange: (change: BuildChange) => Promise<void>;
}) {
  const form = build.form ?? {};
  const text = (key: string) => (typeof form[key] === "string" ? (form[key] as string) : "");
  if (word === "agent") return <AgentField presets={presets} value={text("presetId")} onChange={(presetId) => onChange({ presetId })} />;
  if (word === "where") {
    return (
      <label className="au-check">
        <input type="checkbox" checked={form.dmSelf === true} onChange={(e) => void onChange({ dmSelf: e.target.checked })} />
        Also send it to my Slack DM
      </label>
    );
  }
  if (word === "account") {
    return (
      <select className="au-input" aria-label="GitHub account" value={text("account")} onChange={(e) => void onChange({ account: e.target.value })}>
        {accounts.some((a) => a.login === text("account")) ? null : <option value={text("account")}>{text("account") || "Choose an account"}</option>}
        {accounts.map((a) => (
          <option key={a.login} value={a.login}>
            {a.login}
          </option>
        ))}
      </select>
    );
  }
  return <WhenEditor form={form} cron={preview.schedule?.cron ?? null} onChange={onChange} />;
}

/** Days and a time, set together: a time typed half-way is not a change yet. */
function WhenEditor({ form, cron, onChange }: { form: Record<string, unknown>; cron: string | null; onChange: (change: BuildChange) => Promise<void> }) {
  const simple = cron ? splitSimpleCron(cron) : null;
  const [days, setDays] = useState<string[]>(() =>
    Array.isArray(form.days) && form.days.length ? (form.days as string[]) : (simple?.days ?? ["mon", "tue", "wed", "thu", "fri"]),
  );
  const [time, setTime] = useState(() => (typeof form.time === "string" && form.time ? form.time : (simple?.time ?? "09:00")));
  return (
    <div className="au-when">
      <div className="au-daypicker" role="group" aria-label="Days">
        {DAYS.map((d) => (
          <button
            key={d.key}
            type="button"
            className="au-day"
            aria-pressed={days.includes(d.key)}
            onClick={() => setDays((list) => (list.includes(d.key) ? list.filter((k) => k !== d.key) : [...list, d.key]))}
          >
            {d.label}
          </button>
        ))}
      </div>
      <div className="au-when-foot">
        <input className="au-input au-input--time" type="time" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} />
        <button type="button" className="rs-button rs-button--primary" disabled={!days.length || !time} onClick={() => void onChange({ days, time })}>
          Set
        </button>
      </div>
    </div>
  );
}

/**
 * The dry run (mockup › 8c): optional, never required for Turn on. A scheduled prompt runs once
 * for real and shows what it would deliver; a review reads its repositories as its account.
 */
function Trial({ trial, trying, prompt, disabled, onTry }: { trial: BuildTrial | null; trying: boolean; prompt: boolean; disabled: boolean; onTry: () => void }) {
  return (
    <section className="au-build-trial" aria-label="Dry run" data-ok={trial ? String(trial.ok) : undefined}>
      {prompt ? (
        <p className="au-build-trial-warn" role="note">
          <TriangleAlert size={14} aria-hidden />
          <span>
            <strong>This really runs.</strong> Lotus sends no DM, Sheet or Drive, but the agent keeps its own tools: if the
            prompt posts, comments or changes something, that happens now. Point it at a test channel or repo first.
          </span>
        </p>
      ) : null}
      <div className="au-build-trial-head">
        <button type="button" className="rs-button" disabled={disabled || trying} onClick={onTry}>
          {trying ? <Loader2 size={13} className="rs-status--busy" aria-hidden /> : <FlaskConical size={13} aria-hidden />}
          {trying ? "Trying it…" : trial ? "Try it again" : "Try it once"}
        </button>
        <span className="au-hint">
          {prompt ? "Runs it once now with its agent and shows what it would deliver. Nothing is kept." : "Reads each repository as its GitHub account."}
        </span>
      </div>
      {trial && !trying ? (
        <>
          <p className="au-build-trial-summary">
            {trial.ok ? <Check size={13} aria-hidden /> : <CircleX size={13} aria-hidden />}
            {trial.summary}
          </p>
          {trial.text ? <div className="au-build-trial-text">{trial.text}</div> : null}
          {trial.lines.length ? (
            <ul className="au-build-checks" aria-label="Repositories">
              {trial.lines.map((l) => (
                <li key={l.label} data-ok={l.ok || undefined}>
                  {l.ok ? <Check size={13} aria-hidden /> : <CircleX size={13} aria-hidden />}
                  <span className="au-build-check-label">{l.label}</span>
                  <span className="au-build-check-detail">{l.detail}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
