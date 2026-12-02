"use client";
import { Ban, CreditCard, Eye, FileDown, Info, LockKeyhole, MousePointer2, Plus } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import {
  BUILT_IN_TRUSTED_SITES,
  isLikelySite,
  normalizeSite,
  readBrowserAgentSettings,
  type BrowserAgentsCan,
} from "@/lib/browser-agent-settings";
import { readBrowserLinkSettings, type LinkOpenPreference } from "@/lib/link-router";
import { formatShortcut } from "@/lib/hotkeys/format-shortcut";
import { Button } from "@/components/ui/button";
import { Chip, ChipMonogram } from "@/components/ui/chip";
import { ChoiceCards, type ChoiceCardOption } from "@/components/ui/choice-cards";
import { FieldHint, InputGroup } from "@/components/ui/input-group";
import { SettingsFileSection } from "../components/SettingsFileSection";
import { SettingsGroup } from "../components/SettingsGroup";
import { SettingsSection } from "../components/SettingsSection";
import { SettingSelectRow } from "../components/SettingSelectRow";
import { SettingToggleRow } from "../components/SettingToggleRow";

const OPEN_IN: Array<{ value: LinkOpenPreference; label: string }> = [
  { value: "lotus", label: "Lotus Browser" },
  { value: "system", label: "System browser" },
];

const LEVELS: ChoiceCardOption<BrowserAgentsCan>[] = [
  { value: "off", icon: Ban, title: "Nothing", detail: "Agents cannot use the browser." },
  { value: "read", icon: Eye, title: "Read", detail: "Open pages and read them." },
  { value: "act", icon: MousePointer2, title: "Read and act", detail: "Also click, type and submit." },
];

const ALWAYS_ASKS = [
  { icon: LockKeyhole, title: "Passwords and codes", detail: "Passwords, PINs, one-time codes" },
  { icon: CreditCard, title: "Payments", detail: "Card number, expiry, security code" },
  { icon: FileDown, title: "Files", detail: "Any upload or download" },
] as const;

/**
 * Lotus › Browser: where a clicked link opens (read by `lib/link-router.ts` on each click), and
 * what the agent of a chat or Code workspace may do in the browser next to it (read by Rust on
 * each agent request, `browser_agent_policy.rs`). Mockup: mockups/browser-settings.html.
 */
export function BrowserSection() {
  return (
    <div className="flex flex-col gap-6">
      <p className="bset-lede">Where links open, and what agents may do in the browser next to them.</p>
      <SettingsSection label="Links">
        <SettingsFileSection>
          {(settings, update) => {
            const links = readBrowserLinkSettings(settings);
            const set = (change: Partial<typeof links>) => update({ browser: { ...settings.browser, ...links, ...change } });
            return (
              <>
                <SettingSelectRow
                  title="Open links in"
                  description={
                    <>
                      Links from a chat, a terminal or a task. <kbd className="ui-kbd-inline">{formatShortcut("⌘")}</kbd>-click opens
                      the other one.
                    </>
                  }
                  selectLabel="Open links in"
                  options={OPEN_IN}
                  value={links.openLinksIn}
                  onChange={(openLinksIn) => set({ openLinksIn })}
                />
                <SettingToggleRow
                  title="Always open local pages in Lotus"
                  description="localhost and 127.0.0.1 open here, whatever you pick above."
                  checked={links.localAlwaysLotus}
                  onChange={(localAlwaysLotus) => set({ localAlwaysLotus })}
                />
              </>
            );
          }}
        </SettingsFileSection>
      </SettingsSection>
      <SettingsGroup title="Agents in your browser" meta="Chat and Code">
        <SettingsFileSection>{(settings, update) => <AgentBlocks settings={settings} update={update} />}</SettingsFileSection>
      </SettingsGroup>
    </div>
  );
}

type Settings = Parameters<Parameters<typeof SettingsFileSection>[0]["children"]>[0];
type Update = Parameters<Parameters<typeof SettingsFileSection>[0]["children"]>[1];

function AgentBlocks({ settings, update }: { settings: Settings; update: Update }) {
  const agents = readBrowserAgentSettings(settings);
  const browser = (settings.browser && typeof settings.browser === "object" ? settings.browser : {}) as Record<string, unknown>;
  const set = (change: Partial<typeof agents>) => update({ browser: { ...browser, agents: { ...agents, ...change } } });
  const off = agents.can === "off";
  return (
    <div className="bset-card">
      <div className="bset-block">
        <BlockHead title="What agents can do" detail="The agent sees pages as you do, signed in. On a site you have not trusted, it asks first." />
        <ChoiceCards label="What agents can do" options={LEVELS} value={agents.can} onChange={(can) => set({ can })} />
      </div>
      <div className="bset-block" data-dim={off ? "" : undefined}>
        <BlockHead title="Trusted sites" detail="Agents work here without asking. Add your own dev and staging sites." />
        <TrustedSites
          sites={agents.trustedSites}
          onChange={(trustedSites) => set({ trustedSites })}
        />
      </div>
      <div className="bset-block" data-dim={off ? "" : undefined}>
        <BlockHead
          title="Always asks first"
          detail="On every site, trusted or not."
          aside={
            <span className="bset-lockline">
              <LockKeyhole size={12} aria-hidden />
              Cannot be turned off
            </span>
          }
        />
        <ul className="bset-asks">
          {ALWAYS_ASKS.map(({ icon: Icon, title, detail }) => (
            <li key={title} className="bset-ask">
              <span className="bset-ask-icon" aria-hidden>
                <Icon size={14} />
              </span>
              <b>{title}</b>
              <small>{detail}</small>
            </li>
          ))}
        </ul>
      </div>
      {off ? (
        <p className="bset-note" role="status">
          <Info size={14} aria-hidden />
          Agents cannot open or read pages now. Your sites stay saved for when you turn it back on.
        </p>
      ) : null}
    </div>
  );
}

function BlockHead({ title, detail, aside }: { title: string; detail: string; aside?: ReactNode }) {
  return (
    <div className="bset-head">
      <div>
        <div className="bset-title">{title}</div>
        <div className="bset-detail">{detail}</div>
      </div>
      {aside}
    </div>
  );
}

const HINT = "Press Enter to add. A port is optional, like localhost:4000.";

function TrustedSites({ sites, onChange }: { sites: string[]; onChange: (sites: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const hintId = useId();

  const add = (raw: string) => {
    const parts = raw.split(/[\s,]+/).filter(Boolean);
    if (parts.length === 0) return;
    const clean: string[] = [];
    for (const part of parts) {
      const site = normalizeSite(part);
      if (!site || !isLikelySite(site)) {
        setError(`“${part}” is not a site address. Use a host, like staging.acme.dev.`);
        return;
      }
      clean.push(site);
    }
    onChange([...new Set([...sites, ...clean])]);
    setDraft("");
    setError(null);
  };

  return (
    <>
      {sites.length > 0 ? (
        <ul className="bset-sites" aria-label="Your trusted sites">
          {sites.map((site) => {
            const bad = !isLikelySite(site);
            return (
              <Chip
                key={site}
                as="li"
                tone={bad ? "danger" : "default"}
                title={bad ? "Not a site address. Remove it." : undefined}
                leading={<ChipMonogram>{bad ? "!" : monogram(site)}</ChipMonogram>}
                onRemove={() => onChange(sites.filter((s) => s !== site))}
                removeLabel={`Remove ${site}`}
              >
                {site}
              </Chip>
            );
          })}
        </ul>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          add(draft);
        }}
      >
        <InputGroup
          leading={<Plus size={14} />}
          invalid={Boolean(error)}
          aria-label="Add a trusted site"
          aria-describedby={hintId}
          placeholder="Add a site, like staging.acme.dev"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text");
            if (!/[\s,]/.test(text.trim())) return;
            event.preventDefault();
            add(text);
          }}
          trailing={
            <Button type="submit" variant="primary" size="sm" disabled={!draft.trim()}>
              Add
            </Button>
          }
        />
      </form>
      <FieldHint id={hintId} error={Boolean(error)}>
        {error ?? HINT}
      </FieldHint>
      <div className="bset-sub">Always trusted</div>
      <ul className="bset-sites" aria-label="Always trusted">
        {BUILT_IN_TRUSTED_SITES.map((site) => (
          <Chip key={site} as="li" tone="fixed" leading={<LockKeyhole size={11} />}>
            {site}
          </Chip>
        ))}
      </ul>
    </>
  );
}

/** First letter of the name a site goes by: `www.youtube.com` → `y`. */
function monogram(site: string): string {
  return site.replace(/^\*\./, "").replace(/^www\./, "").charAt(0);
}
