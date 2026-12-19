import { normalizeBrowserUrl } from "../../browser-url";
import { str } from "../args";
import { candidatesOf, nameError } from "../errors";
import { resolveNodeByName, uniqueRefs } from "../name-resolution";
import type { CanvasNodeRef, IntentDef, NlCommandContext } from "../types";

function selectedBrowserRef(ctx: NlCommandContext): CanvasNodeRef | null {
  const selected = new Set(ctx.selectedNodeIds ?? []);
  if (selected.size === 0) return null;
  const browsers = uniqueRefs(ctx.nodeRefs.filter((ref) => ref.kind === "browser" && selected.has(ref.id)));
  return browsers.length === 1 ? browsers[0] : null;
}

function onlyBrowserRef(ctx: NlCommandContext): CanvasNodeRef | null {
  const browsers = uniqueRefs(ctx.nodeRefs.filter((ref) => ref.kind === "browser"));
  return browsers.length === 1 ? browsers[0] : null;
}

function resolveBrowserForNavigation(target: string | undefined, ctx: NlCommandContext): CanvasNodeRef | { error: string } {
  if (target) {
    const browser = resolveNodeByName(target, ctx.nodeRefs, { kind: "browser" });
    if (browser.ok) return browser.ref;
    return nameError(target, browser.reason, "browser");
  }

  const selected = selectedBrowserRef(ctx);
  if (selected) return selected;

  const only = onlyBrowserRef(ctx);
  if (only) return only;

  const browserCount = uniqueRefs(ctx.nodeRefs.filter((ref) => ref.kind === "browser")).length;
  return browserCount > 1
    ? { error: "Which browser should I navigate?" }
    : { error: "No browser is open on the canvas." };
}

export const openBrowserIntent: IntentDef = {
  name: "open_browser",
  description: "Open a browser node — standalone, or open/focus one wired to a named terminal.",
  destructive: false,
  speak: (i) =>
    i.action === "open_browser"
      ? i.target
        ? `Opening a browser on ${i.target}`
        : i.url
          ? `Opening a browser at ${i.url}`
          : "Opening a browser"
      : "",
  promptSchema: () => `{"action":"open_browser","url":<optional url>,"target":<optional terminal name to attach to>}`,
  toolParams: () => ({
    type: "object",
    properties: {
      url: { type: "string", description: "Optional URL to open (defaults to a blank page)." },
      target: { type: "string", description: "Optional terminal name to attach or focus the browser on." },
    },
  }),
  parse: (raw) => {
    const url = str(raw.url);
    const target = str(raw.target);
    return { action: "open_browser", ...(url ? { url: normalizeBrowserUrl(url) } : {}), ...(target ? { target } : {}) };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "open_browser") return { error: "intent mismatch" };
    if (intent.target) {
      const browser = resolveNodeByName(intent.target, ctx.nodeRefs, { kind: "browser" });
      if (browser.ok) {
        return {
          effect: {
            kind: "command",
            command: intent.url
              ? { kind: "navigate-browser-node", nodeId: browser.id, url: intent.url }
              : { kind: "focus-node", nodeId: browser.id },
          },
          destructive: false,
          summary: intent.url ? `Open ${intent.url} in ${browser.ref.name}` : `Focus ${browser.ref.name}`,
        };
      }
      const r = resolveNodeByName(intent.target, ctx.nodeRefs, { kind: "terminal" });
      if (!r.ok) return nameError(intent.target, r.reason, "browser or terminal", candidatesOf(r));
      return {
        effect: { kind: "command", command: { kind: "open-browser-for-terminal", terminalId: r.id, url: intent.url } },
        destructive: false,
        summary: `Open browser on ${intent.target}`,
      };
    }
    return {
      effect: { kind: "command", command: { kind: "create-browser", url: intent.url, focus: true } },
      destructive: false,
      summary: intent.url ? `Open browser at ${intent.url}` : "Open a browser",
    };
  },
};

export const navigateBrowserIntent: IntentDef = {
  name: "navigate_browser",
  description: "Navigate an existing browser node to a URL. If no target is named, use the selected browser or the only browser on the canvas.",
  destructive: false,
  speak: (i) =>
    i.action === "navigate_browser"
      ? `Navigating ${i.target ?? "the browser"} to ${i.url}`
      : "",
  promptSchema: () => `{"action":"navigate_browser","url":<required url or site name>,"target":<optional browser name, e.g. "Browser 1">}`,
  toolParams: () => ({
    type: "object",
    properties: {
      url: { type: "string", description: "URL or site name to navigate to, e.g. https://youtube.com or YouTube." },
      target: { type: "string", description: 'Optional browser node name, e.g. "Browser 1". Omit to use the selected browser.' },
    },
    required: ["url"],
  }),
  parse: (raw) => {
    const url = str(raw.url);
    const target = str(raw.target);
    if (!url) return { error: "Where should I navigate the browser?" };
    return { action: "navigate_browser", url: normalizeBrowserUrl(url), ...(target ? { target } : {}) };
  },
  resolve: (intent, ctx) => {
    if (intent.action !== "navigate_browser") return { error: "intent mismatch" };
    if (intent.target) {
      const browser = resolveNodeByName(intent.target, ctx.nodeRefs, { kind: "browser" });
      if (browser.ok) {
        return {
          effect: { kind: "command", command: { kind: "navigate-browser-node", nodeId: browser.id, url: intent.url } },
          destructive: false,
          summary: `Navigate ${browser.ref.name} to ${intent.url}`,
        };
      }
      const terminal = resolveNodeByName(intent.target, ctx.nodeRefs, { kind: "terminal" });
      if (terminal.ok) {
        return {
          effect: { kind: "command", command: { kind: "open-browser-for-terminal", terminalId: terminal.id, url: intent.url } },
          destructive: false,
          summary: `Navigate browser on ${terminal.ref.name} to ${intent.url}`,
        };
      }
      return nameError(intent.target, browser.reason, "browser or terminal");
    }
    const browser = resolveBrowserForNavigation(intent.target, ctx);
    if ("error" in browser) return browser;
    return {
      effect: { kind: "command", command: { kind: "navigate-browser-node", nodeId: browser.id, url: intent.url } },
      destructive: false,
      summary: `Navigate ${browser.name} to ${intent.url}`,
    };
  },
};
