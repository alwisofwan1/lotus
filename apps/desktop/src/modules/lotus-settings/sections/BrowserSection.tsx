"use client";
import { readBrowserLinkSettings, type LinkOpenPreference } from "@/lib/link-router";
import { formatShortcut } from "@/lib/hotkeys/format-shortcut";
import { SettingsFileSection } from "../components/SettingsFileSection";
import { SettingsSection } from "../components/SettingsSection";
import { SettingSelectRow } from "../components/SettingSelectRow";
import { SettingToggleRow } from "../components/SettingToggleRow";

const OPEN_IN: Array<{ value: LinkOpenPreference; label: string }> = [
  { value: "lotus", label: "Lotus Browser" },
  { value: "system", label: "System browser" },
];

/**
 * Lotus › Browser: where a clicked link opens. Read by `lib/link-router.ts` on each click, so a
 * change applies to the next one.
 */
export function BrowserSection() {
  return (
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
  );
}
