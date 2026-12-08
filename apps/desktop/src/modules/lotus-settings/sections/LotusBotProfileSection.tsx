"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { kb, textBytes, unusedStarters, withStarter } from "@/modules/chat/domain/lotusbot-memory";
import { getLotusBotProfile, saveLotusBotProfile } from "@/modules/chat/runtime/chat-runtime-client";
import { SettingsGroup } from "../components/SettingsGroup";

const CAP = 4096;

/**
 * Settings › LotusBot › About you (#386, mockups/lotusbot-profile-memory.html): the User Profile,
 * free text LotusBot reads with every message. Starters add a first line and go once used. Saves on leaving the field.
 */
export function LotusBotProfileSection() {
  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    getLotusBotProfile().then(
      (profile) => {
        setSaved(profile.text);
        setText(profile.text);
      },
      (e) => setError(String(e)),
    );
  }, []);

  if (saved === null) return error ? <p role="alert" className="ds-t-meta text-red-400">{error}</p> : null;

  const save = () => {
    if (text.trim() === saved.trim()) return;
    saveLotusBotProfile(text).then(
      (profile) => {
        setSaved(profile.text);
        setError(null);
      },
      (e) => setError(String(e)),
    );
  };
  const bytes = textBytes(text);
  const starters = unusedStarters(text);
  const addStarter = (line: string) => {
    const next = withStarter(text, line);
    setText(next);
    // The caret goes to the end of the new line, ready to type.
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(next.length, next.length);
    });
  };

  return (
    <SettingsGroup
      title="About you"
      description="Who you are and how you work. LotusBot reads this with every message."
      footer={error ? <span role="alert" className="text-red-400">{error}</span> : undefined}
    >
      <div className="lotusbot-sheet">
        <textarea
          ref={setField}
          aria-label="About you"
          rows={4}
          value={text}
          placeholder="Start anywhere, or pick a starter below."
          onChange={(e) => setText(e.target.value)}
          onBlur={save}
        />
        <div className="lotusbot-sheet-bar">
          {starters.map((s) => (
            <button key={s.label} type="button" className="lotusbot-starter" onMouseDown={(e) => e.preventDefault()} onClick={() => addStarter(s.line)}>
              ＋ {s.label}
            </button>
          ))}
          <span className="flex-1" />
          <span
            className="lotusbot-ring"
            data-over={bytes > CAP ? "" : undefined}
            style={{ "--p": Math.min(100, (bytes / CAP) * 100) } as CSSProperties}
            aria-hidden
          />
          <span className="lotusbot-count">{kb(bytes)} / 4 KB</span>
        </div>
      </div>
      {bytes > CAP ? <p className="lotusbot-over">Over 4 KB: LotusBot gets only the first 4 KB of this text.</p> : null}
    </SettingsGroup>
  );
}
