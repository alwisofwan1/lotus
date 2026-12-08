"use client";
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { SOUL_PRESETS, soulAvatar, soulBytes, soulMeter, soulSource, type LotusBotSoul, type SoulSource } from "@/modules/chat/domain/lotusbot-soul";
import { LotusBotMark } from "@/modules/chat/ui/LotusBotMark";
import { getLotusBotSoul, saveLotusBotSoul } from "@/modules/chat/runtime/chat-runtime-client";
import { SettingRow, SettingsGroup } from "../components/SettingsGroup";

const EMOJI = ["🪷", "🤖", "🦉", "🦊", "✨"];

type Status = { kind: "idle" } | { kind: "saved" } | { kind: "error"; message: string };

/**
 * Settings › LotusBot › Identity and Soul (#383, mockups/lotusbot.html state 04). Saved to `soul.md`
 * in LotusBot's folder by Rust; a new name renames LotusBot's thread. Fields save when you leave them.
 */
export function LotusBotSoulSection() {
  const [saved, setSaved] = useState<LotusBotSoul | null>(null);
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // The preset the text was last filled from, so an edit reads "Casual, edited" (never saved).
  const [startedFrom, setStartedFrom] = useState<string | null>(null);
  const [replacing, setReplacing] = useState<string | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    getLotusBotSoul().then(
      ({ soul }) => {
        setSaved(soul);
        setName(soul.name);
        setBody(soul.body);
      },
      (error) => setStatus({ kind: "error", message: String(error) }),
    );
  }, []);

  if (!saved) return null;

  const save = (patch: Partial<LotusBotSoul>) => {
    const next = { ...saved, ...patch };
    if (next.name === saved.name && next.avatar === saved.avatar && next.body === saved.body) return;
    saveLotusBotSoul(next).then(
      ({ soul }) => {
        setSaved(soul);
        setStatus({ kind: "saved" });
      },
      (error) => setStatus({ kind: "error", message: String(error) }),
    );
  };

  const meter = soulMeter(soulBytes(body));
  const shownName = name.trim() || saved.name;
  const initial = soulAvatar({ name: shownName, avatar: null });
  const avatars = [{ value: null as string | null, label: initial, aria: `Initial ${initial}` }, ...EMOJI.map((e) => ({ value: e, label: e, aria: `Avatar ${e}` }))];
  if (saved.avatar && !EMOJI.includes(saved.avatar)) avatars.push({ value: saved.avatar, label: saved.avatar, aria: `Avatar ${saved.avatar}` });
  const source = soulSource(body, startedFrom);

  const fill = (label: string) => {
    setBody(SOUL_PRESETS.find((p) => p.label === label)?.body ?? "");
    setStartedFrom(label);
    setReplacing(null);
    editor.current?.focus();
  };
  // A preset never overwrites the user's own words without asking.
  const pick = (label: string) => (source.kind === "own" || source.kind === "edited" ? setReplacing(label) : fill(label));

  return (
    <div className="flex flex-col gap-6">
      <SettingsGroup title="Identity" description="Shown on the rail, in the chat header, in Pocket, and the name voice answers to.">
        <SettingRow label="Name">
          <Input
            aria-label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => save({ name })}
            onKeyDown={(e) => { if (e.key === "Enter") save({ name }); }}
            className="w-56"
          />
        </SettingRow>
        <SettingRow label="Avatar" description="Its initial, or one emoji.">
          <div role="radiogroup" aria-label="Avatar" className="lotusbot-avatars">
            {avatars.map((a) => (
              <button
                key={a.aria}
                type="button"
                role="radio"
                aria-checked={saved.avatar === a.value}
                aria-label={a.aria}
                onClick={() => save({ avatar: a.value })}
                className="lotusbot-avatar-pick"
              >
                {a.label}
              </button>
            ))}
            <OtherEmoji onPick={(emoji) => save({ avatar: emoji })} />
          </div>
        </SettingRow>
        <div className="lotusbot-preview" aria-label="Looks like this">
          <span>Looks like this</span>
          <span className="lotusbot-preview-row">
            <LotusBotMark text={saved.avatar ?? initial} />
            <span>{shownName}</span>
          </span>
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="Soul"
        meta={meter.label}
        description="How it speaks and behaves, in your words. It applies from LotusBot's next message."
        footer="🔒 Approvals are not part of the Soul. Nothing written here can turn them off."
      >
        <SettingRow
          label="Start from a preset"
          body={
            <>
              {replacing ? (
                <div className="lotusbot-replace" role="group" aria-label="Replace the Soul text">
                  <span>Replace your text with {replacing}?</span>
                  <span className="flex-1" />
                  <Button size="sm" variant="secondary" onClick={() => setReplacing(null)}>
                    Keep mine
                  </Button>
                  <Button size="sm" variant="primary" onMouseDown={(e) => e.preventDefault()} onClick={() => fill(replacing)}>
                    Replace
                  </Button>
                </div>
              ) : null}
              <textarea
                ref={editor}
                aria-label="Soul"
                rows={8}
                value={body}
                placeholder="Tone, language, character… or start from a preset."
                onChange={(e) => setBody(e.target.value)}
                onBlur={() => save({ body })}
                className="ui-field w-full"
              />
              <p className="ds-t-meta mt-1 text-(--ds-text-muted)" style={{ margin: 0 }}>
                {sourceLine(source)}
              </p>
              {meter.over ? (
                <p className="ds-t-meta mt-1 text-(--ds-warning)" style={{ margin: 0 }}>
                  Over 4 KB: LotusBot gets only the first 4 KB of this text.
                </p>
              ) : null}
            </>
          }
        >
          <div className="ui-seg" role="group" aria-label="Soul presets">
            {SOUL_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="ui-seg-btn"
                aria-pressed={source.kind === "preset" && source.label === preset.label}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(preset.label)}
              >
                {source.kind === "preset" && source.label === preset.label ? <Check size={12} aria-hidden /> : null}
                {preset.label}
              </button>
            ))}
          </div>
        </SettingRow>
      </SettingsGroup>

      {status.kind === "error" ? (
        <p role="alert" className="ds-t-meta leading-relaxed text-red-400" style={{ margin: 0 }}>
          {status.message}
        </p>
      ) : (
        <p role="status" aria-live="polite" className="ds-t-meta h-4 text-(--text-muted)" style={{ margin: 0 }}>
          {status.kind === "saved" ? "Saved" : ""}
        </p>
      )}
    </div>
  );
}

function sourceLine(source: SoulSource): string {
  switch (source.kind) {
    case "preset":
      return `Using ${source.label}`;
    case "edited":
      return `${source.label}, edited`;
    case "own":
      return "Your own text";
    case "empty":
      return "Empty: LotusBot speaks in its default way.";
  }
}

/** One emoji of the user's own, picked with the system emoji keyboard or pasted. */
function OtherEmoji({ onPick }: { onPick: (emoji: string) => void }) {
  const [draft, setDraft] = useState("");
  const commit = () => {
    const emoji = draft.trim();
    if (emoji) onPick(emoji);
    setDraft("");
  };
  return (
    <Input
      aria-label="Other emoji"
      placeholder="＋"
      title="Other emoji"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
      className="lotusbot-avatar-other"
    />
  );
}
