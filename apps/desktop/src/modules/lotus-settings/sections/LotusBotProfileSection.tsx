"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { kb, textBytes, unusedStarters, withStarter } from "@/modules/chat/domain/lotusbot-memory";
import { getLotusBotProfile, saveLotusBotProfile } from "@/modules/chat/runtime/chat-runtime-client";
import { SettingRow, SettingsGroup } from "../components/SettingsGroup";

const CAP = 4096;

/**
 * Settings › LotusBot › About you (#386): the User Profile, free text LotusBot reads with every
 * message. Laid out like the Soul above it. Starters add a first line and go once used; the text
 * saves when you leave the field.
 */
export function LotusBotProfileSection() {
  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);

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
      field.current?.focus();
      field.current?.setSelectionRange(next.length, next.length);
    });
  };

  return (
    <SettingsGroup
      title="About you"
      meta={`${kb(bytes)} / 4 KB`}
      description="Who you are and how you work. LotusBot reads this with every message."
      footer={error ? <span role="alert" className="text-red-400">{error}</span> : undefined}
    >
      <SettingRow
        label="Add a line"
        body={
          <>
            <textarea
              ref={field}
              aria-label="About you"
              rows={4}
              value={text}
              placeholder="Your role, projects, working hours, how you like answers…"
              onChange={(e) => setText(e.target.value)}
              onBlur={save}
              className="ui-field w-full"
            />
            {bytes > CAP ? (
              <p className="ds-t-meta mt-1 text-(--ds-warning)" style={{ margin: 0 }}>
                Over 4 KB: LotusBot gets only the first 4 KB of this text.
              </p>
            ) : null}
          </>
        }
      >
        {starters.map((s) => (
          <Button key={s.label} size="sm" variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => addStarter(s.line)}>
            ＋ {s.label}
          </Button>
        ))}
      </SettingRow>
    </SettingsGroup>
  );
}
