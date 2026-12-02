import { getSettings, saveSettings } from "@/lib/tauri-api";
import { emitLotusSettingsChanged } from "@/modules/settings/services/settings-events";

/**
 * Settings › Browser › Agents in your browser (audit step 7b): `browser.agents` in the settings
 * file. Rust reads the same keys on each agent request (`browser_agent_policy.rs`); keep the two
 * in step.
 */
export type BrowserAgentsCan = "off" | "read" | "act";

export interface BrowserAgentSettings {
  can: BrowserAgentsCan;
  /** `host`, `host:port` or `*.domain`. The local sites below are always trusted, never listed. */
  trustedSites: string[];
}

export const DEFAULT_BROWSER_AGENT_SETTINGS: BrowserAgentSettings = { can: "act", trustedSites: [] };

/** Shown as fixed chips: Rust trusts them without a list entry. */
export const BUILT_IN_TRUSTED_SITES = ["localhost", "127.0.0.1", "*.local", "Project files"] as const;

export function readBrowserAgentSettings(settings: unknown): BrowserAgentSettings {
  const browser = (settings as { browser?: unknown } | null | undefined)?.browser;
  const raw = browser && typeof browser === "object" ? (browser as { agents?: unknown }).agents : undefined;
  if (!raw || typeof raw !== "object") return DEFAULT_BROWSER_AGENT_SETTINGS;
  const { can, trustedSites } = raw as Record<string, unknown>;
  const sites = Array.isArray(trustedSites)
    ? trustedSites.flatMap((site) => {
        const clean = typeof site === "string" ? normalizeSite(site) : null;
        return clean ? [clean] : [];
      })
    : [];
  return { can: can === "off" || can === "read" ? can : "act", trustedSites: [...new Set(sites)] };
}

/** `https://Staging.Acme.dev/x` → `staging.acme.dev`; keeps a port and a leading `*.`. Null when not a site. */
export function normalizeSite(raw: string): string | null {
  let site = raw.trim().toLowerCase();
  const scheme = site.indexOf("://");
  if (scheme >= 0) site = site.slice(scheme + 3);
  site = site.split(/[/?#]/)[0].replace(/\.+$/, "");
  const host = site.startsWith("*.") ? site.slice(2) : site;
  if (!host || !/^[a-z0-9.\-:[\]]+$/.test(host)) return null;
  return site;
}

/** File endings that read as a top-level domain but name a file. */
const FILE_ENDINGS = new Set(["html", "htm", "php", "asp", "aspx", "jsp", "js", "mjs", "ts", "css", "json", "xml", "txt", "md", "pdf", "png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "zip"]);

/**
 * True when a normalized entry names a site: `localhost`, an IP address, or a host with a
 * top-level domain, each with an optional port. Seen 2026-12-02: `page2.html` sat in the list,
 * written when a relative path was read as a host; it passes `normalizeSite` and names no site.
 */
export function isLikelySite(site: string): boolean {
  const host = (site.startsWith("*.") ? site.slice(2) : site).replace(/:\d+$/, "");
  if (host === "localhost" || /^\[[0-9a-f:.]+\]$/.test(host)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host.split(".").every((n) => Number(n) <= 255);
  const labels = host.split(".");
  if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))) return false;
  if (labels.length === 1) return /[a-z]/.test(host);
  const top = labels[labels.length - 1];
  return (/^[a-z]{2,}$/.test(top) || top.startsWith("xn--")) && !FILE_ENDINGS.has(top);
}

/** Adds `site` to the trusted list, through the same file the Settings page writes. */
export async function trustBrowserSite(site: string): Promise<void> {
  const clean = normalizeSite(site);
  if (!clean || !isLikelySite(clean)) return;
  const settings = (await getSettings()) as Record<string, unknown>;
  const browser = (settings.browser && typeof settings.browser === "object" ? settings.browser : {}) as Record<string, unknown>;
  const agents = readBrowserAgentSettings(settings);
  if (agents.trustedSites.includes(clean)) return;
  const rawAgents = (browser.agents && typeof browser.agents === "object" ? browser.agents : {}) as Record<string, unknown>;
  const next = {
    ...settings,
    browser: { ...browser, agents: { ...rawAgents, can: agents.can, trustedSites: [...agents.trustedSites, clean] } },
  };
  await saveSettings(next);
  emitLotusSettingsChanged(next);
}
