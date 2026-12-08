"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { SOUL_PRESETS, soulAvatar, soulBytes, soulMeter, type LotusBotSoul } from "@/modules/chat/domain/lotusbot-soul";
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
  const initial = soulAvatar({ name: name || saved.name, avatar: null });
  const avatars = [{ value: null, label: initial, aria: `Initial ${initial}` }, ...EMOJI.map((e) => ({ value: e, label: e, aria: `Avatar ${e}` }))];
  if (saved.avatar && !EMOJI.includes(saved.avatar)) avatars.push({ value: saved.avatar, label: saved.avatar, aria: `Avatar ${saved.avatar}` });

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
          <div role="radiogroup" aria-label="Avatar" className="flex items-center gap-1">
            {avatars.map((a) => (
              <button
                key={a.aria}
                type="button"
                role="radio"
                aria-checked={saved.avatar === a.value}
                aria-label={a.aria}
                onClick={() => save({ avatar: a.value })}
                className="ui-btn grid size-8 place-items-center rounded-full p-0 aria-checked:border-(--text-muted)"
                data-variant="ghost"
              >
                {a.label}
              </button>
            ))}
            <OtherEmoji onPick={(emoji) => save({ avatar: emoji })} />
          </div>
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup
        title="Soul"
        meta={meter.label}
        description="How it speaks and behaves, in your words. It applies from LotusBot's next message."
        footer="🔒 Approvals are not part of the Soul. Nothing written here can turn them off."
      >
        <SettingRow
          label="Start from"
          body={
            <>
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
              {meter.over ? (
                <p className="ds-t-meta mt-1 text-(--warning,#d97706)" style={{ margin: 0 }}>
                  Over 4 KB: LotusBot gets only the first 4 KB of this text.
                </p>
              ) : null}
            </>
          }
        >
          <div className="flex gap-1">
            {SOUL_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                size="sm"
                variant="ghost"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setBody(preset.body);
                  editor.current?.focus();
                }}
              >
                {preset.label}
              </Button>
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
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); }}
      className="w-12 text-center"
    />
  );
}
