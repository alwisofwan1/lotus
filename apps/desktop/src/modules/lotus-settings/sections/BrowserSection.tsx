"use client";
import { CreditCard, FileDown, LockKeyhole } from "lucide-react";
import { useState } from "react";
import { normalizeSite, readBrowserAgentSettings, type BrowserAgentsCan } from "@/lib/browser-agent-settings";
import { readBrowserLinkSettings, type LinkOpenPreference } from "@/lib/link-router";
import { formatShortcut } from "@/lib/hotkeys/format-shortcut";
import { TagInput } from "@/components/ui/tag-input";
import { SettingsFileSection } from "../components/SettingsFileSection";
import { SettingRow } from "../components/SettingsGroup";
import { SettingsSection } from "../components/SettingsSection";
import { SettingSegmentedRow } from "../components/SettingSegmentedRow";
import { SettingSelectRow } from "../components/SettingSelectRow";
import { SettingToggleRow } from "../components/SettingToggleRow";

const OPEN_IN: Array<{ value: LinkOpenPreference; label: string }> = [
  { value: "lotus", label: "Lotus Browser" },
  { value: "system", label: "System browser" },
];

const AGENTS_CAN: Array<{ value: BrowserAgentsCan; label: string }> = [
  { value: "off", label: "Nothing" },
  { value: "read", label: "Read" },
  { value: "act", label: "Read and act" },
];

const ALWAYS_ASKS = [
  { icon: LockKeyhole, title: "Passwords and codes", detail: "Password, PIN and one-time code fields" },
  { icon: CreditCard, title: "Payments", detail: "Card number, expiry and security code" },
  { icon: FileDown, title: "Files", detail: "Uploading or downloading a file" },
] as const;

/**
 * Lotus › Browser: where a clicked link opens (read by `lib/link-router.ts` on each click), and
 * what the agent of a chat or Code workspace may do in the browser next to it (read by Rust on
 * each agent request, `browser_agent_policy.rs`). Mockup: mockups/browser-agent-act.html.
 */
export function BrowserSection() {
  return (
    <>
      <SettingsSection label="Links" description="Where a link you click in a chat, a terminal or a task opens.">
        <SettingsFileSection>
          {(settings, update) => {
            const links = readBrowserLinkSettings(settings);
            const set = (change: Partial<typeof links>) => update({ browser: { ...settings.browser, ...links, ...change } });
            return (
              <>
                <SettingSelectRow
                  title="Open links in"
                  description={`Lotus Browser opens next to where you clicked. ${formatShortcut("⌘")}-click opens the other one.`}
                  selectLabel="Open links in"
                  options={OPEN_IN}
                  value={links.openLinksIn}
                  onChange={(openLinksIn) => set({ openLinksIn })}
                />
                <SettingToggleRow
                  title="Always open local pages in Lotus"
                  description="localhost and 127.0.0.1. Off: they follow “Open links in”."
                  checked={links.localAlwaysLotus}
                  onChange={(localAlwaysLotus) => set({ localAlwaysLotus })}
                />
              </>
            );
          }}
        </SettingsFileSection>
      </SettingsSection>
      <SettingsSection
        label="Agents in your browser"
        description="The agent of a chat or a Code workspace can use the browser next to it. It sees pages as you do, signed in."
      >
        <SettingsFileSection>{(settings, update) => <AgentRows settings={settings} update={update} />}</SettingsFileSection>
      </SettingsSection>
    </>
  );
}

type Settings = Parameters<Parameters<typeof SettingsFileSection>[0]["children"]>[0];
type Update = Parameters<Parameters<typeof SettingsFileSection>[0]["children"]>[1];

function AgentRows({ settings, update }: { settings: Settings; update: Update }) {
  const agents = readBrowserAgentSettings(settings);
  const [shake, setShake] = useState(0);
  const browser = (settings.browser && typeof settings.browser === "object" ? settings.browser : {}) as Record<string, unknown>;
  const set = (change: Partial<typeof agents>) => update({ browser: { ...browser, agents: { ...agents, ...change } } });
  const off = agents.can === "off";
  const add = (raw: string) => {
    const sites = raw.split(/[\s,]+/).filter(Boolean).map(normalizeSite);
    if (sites.length === 0 || sites.some((site) => site === null)) return setShake((n) => n + 1);
    set({ trustedSites: [...new Set([...agents.trustedSites, ...(sites as string[])])] });
  };
  return (
    <>
      <SettingSegmentedRow
        title="Agents can"
        description="On trusted sites. Anywhere else, they ask first."
        options={AGENTS_CAN}
        value={agents.can}
        onChange={(can) => set({ can })}
      />
      <SettingRow
        label="Trusted sites"
        description="Always trusted: localhost, 127.0.0.1, *.local and your project files. Add your own dev sites here."
        muted={off}
        body={
          <TagInput
            values={agents.trustedSites}
            label="Add a trusted site"
            placeholder="+ Add site, like staging.acme.dev"
            onAdd={add}
            onRemove={(index) => set({ trustedSites: agents.trustedSites.filter((_, i) => i !== index) })}
            shake={shake}
          />
        }
      />
      <SettingRow
        label="Always asks first"
        description="On every site, trusted or not. You cannot turn these off."
        muted={off}
        body={
          <div className="browser-agent-always">
            {ALWAYS_ASKS.map(({ icon: Icon, title, detail }) => (
              <div key={title} className="browser-agent-always-item">
                <span className="browser-agent-always-tile" aria-hidden>
                  <Icon size={14} />
                </span>
                <b>{title}</b>
                <small>{detail}</small>
              </div>
            ))}
          </div>
        }
      />
    </>
  );
}
