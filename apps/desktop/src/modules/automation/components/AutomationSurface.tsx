"use client";

import { CalendarClock, ChevronLeft, GitPullRequest, MessageCirclePlus, Plug, Plus, Sparkles, X } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { MenuItem, MenuLabel, MenuSeparator, ResourceMenu, ResourceTabs, SkeletonDetail, SplitButton } from "@/components/resource/resource-kit";
import { SplitHandle } from "@/modules/workspace-shell/components/SplitHandle";
import { useElementSize } from "@/modules/workspace-shell/hooks/useElementSize";
import { DEFAULT_LAYOUT, LAYOUT_BOUNDS, type ShellLayoutPreferences } from "@/modules/workspace-shell/services/layout-preferences";
import { clampSplitSize, computeSplitMax } from "@/modules/workspace-shell/services/split-sizing";

import "@/styles/automation.css";

import { useAutomation } from "../hooks/useAutomation";
import { useAutomationLayout, type AutomationWidths } from "../hooks/useAutomationLayout";
import type { AutomationClient, AutomationDraft, AutomationProject, Subscribe } from "../services/automation-api";
import { needsAttention, pendingByAutomation, waitingItems } from "../services/inbox-model";
import type { OpenAskRequest } from "../services/open-ask-request";
import { FEED_MIN, surfaceFit } from "../services/surface-fit";
import { agentPromptFor, TEMPLATES, type AutomationTemplate } from "../services/templates";
import { AutomationBoundary } from "./AutomationBoundary";
import { AutomationDetail, ReviewNowSection } from "./AutomationDetail";
import { DockAutomation } from "./DockAutomation";
import { DockNew } from "./DockNew";
import type { AgentWatchHost, Watch } from "../services/agent-watch";
import { PrReviewForm, ScheduledPromptForm } from "./AutomationForms";
import { BrowseTab, TemplateIconView } from "./BrowseTab";
import { ChannelHeader } from "./ChannelHeader";
import { CreateWithAgent } from "./CreateWithAgent";
import { InboxTab } from "./InboxTab";
import { InstalledTab } from "./InstalledTab";

/**
 * Automations: three places in one top bar — Today (what waits for you, with what runs now on
 * top), Automations (the list, and one page per automation) and History (what was sent or
 * delivered). No sidebar. On a wide surface the open item reads in a right pane beside the list;
 * Today opens its first item there on its own. On a narrow one the pane covers the list (list → item).
 *
 * Host-agnostic on purpose: everything it needs from where it is mounted comes in through these
 * props (the host contract), and it sizes itself from its own measured width (`surfaceFit`), so the
 * same surface works over Code, beside Chat's rail, or in a narrow Canvas panel. `AutomationPanel`
 * wires the app's own client for hosts that have nothing to pass.
 *
 * Nothing here posts on its own. A review reaches GitHub only through "Send to GitHub", always as
 * a COMMENT review; a channel post only through "Send to channel". Connections (Slack, GitHub)
 * live in their own surface, Connectors.
 */

export interface AutomationSurfaceProps {
  client: AutomationClient;
  subscribe: Subscribe;
  onClose: () => void;
  /** Opens an agent with this prompt; resolves to why not. Absent when there is nowhere to open one. */
  onCreateWithAgent?: (prompt: string) => Promise<string | null>;
  /**
   * A host that can show the agent it opens (the canvas): the Dock's New page then follows it in
   * three steps instead of handing it off (16e v2). Absent: `onCreateWithAgent` as before.
   */
  agentWatch?: AgentWatchHost;
  /** Steps over to Connectors, where Slack and GitHub are set up. */
  onOpenConnectors?: () => void;
  /** The window's workspaces: the projects an automation can run its panes in. */
  projects?: AutomationProject[];
  /** An Ask to show in Inbox (its notification was followed); `seq` changes for each request. */
  openAsk?: OpenAskRequest | null;
  /** The host's stored layout, for the two seam widths. Absent keeps them in this browser's storage. */
  layout?: AutomationWidths;
  onLayoutChange?: (patch: Partial<ShellLayoutPreferences>) => void;
  /**
   * Other work that waits for the user, shown at the top of Inbox and counted in its badge — a
   * Factory Run's questions or spec (FI2). The host knows what each is; Inbox only lists and opens.
   */
  waitingElsewhere?: WaitingElsewhere[];
  /** Opens on this automation's channel, with its settings, instead of Inbox (from Connectors › Used by). */
  initialChannel?: string | null;
  /**
   * `dock`: the Canvas Dock's quiet list (`.pen` 16 v2). The same three tabs (Today · Automations ·
   * History), Running is one live line on top of Today, and New is an icon. Never opens an item on
   * its own: list → item. The Dock's own rail closes and widens it.
   */
  variant?: "full" | "dock";
}

export interface WaitingElsewhere {
  id: string;
  /** e.g. `Factory`. */
  source: string;
  title: string;
  /** What it waits for, in a few words. */
  line: string;
  onOpen: () => void;
}

/** A place in the surface: a tab's view, or one automation's page (`channel`). */
export type SurfaceView = { kind: "inbox" } | { kind: "sent" } | { kind: "all" } | { kind: "browse" } | { kind: "channel"; id: string };
type Route = { page: "view"; view: SurfaceView } | { page: "new"; kind: "agent_prompt" | "pr_review" } | { page: "edit"; id: string };
/** What the right pane shows in Inbox and in a channel: the open item, or the channel's Settings. */
type PaneMode = "reader" | "settings";
type ChannelTab = "open" | "waiting" | "done";

const PANE = LAYOUT_BOUNDS.automationPaneWidth;

/** The three tabs of the top bar; every view and page belongs to one of them. */
type Tab = "inbox" | "all" | "sent";
const TAB_KEYS: Record<string, Tab> = { "1": "inbox", "2": "all", "3": "sent" };

const CHANNEL_SHOW = { open: "all", waiting: "waiting", done: "done" } as const;

export function AutomationSurface({
  client,
  subscribe,
  onClose,
  onCreateWithAgent,
  agentWatch,
  onOpenConnectors,
  projects = [],
  openAsk = null,
  layout,
  onLayoutChange,
  waitingElsewhere = [],
  variant = "full",
  initialChannel = null,
}: AutomationSurfaceProps) {
  const state = useAutomation(client, subscribe);
  const [route, setRoute] = useState<Route>(() =>
    initialChannel ? { page: "view", view: { kind: "channel", id: initialChannel } } : { page: "view", view: { kind: "inbox" } },
  );
  const [paneMode, setPaneMode] = useState<PaneMode>(() => (initialChannel ? "settings" : "reader"));
  const [channelTab, setChannelTab] = useState<ChannelTab>("open");
  /** A Dock reopened while its agent still runs lands back on New, where the watch is. */
  const [composing, setComposing] = useState(() => variant === "dock" && Boolean(agentWatch?.kept));
  /**
   * The Dock's watched "Describe it to an agent": kept here so leaving New and coming back finds it,
   * and mirrored to the host, which outlives a closed Dock (this surface unmounts with it).
   */
  const [watch, setWatchState] = useState<Watch | null>(() => agentWatch?.kept ?? null);
  const setWatch = (next: Watch | null) => {
    setWatchState(next);
    agentWatch?.keep?.(next);
  };
  /**
   * The right pane opens on a user action (a row, Settings, the composer, a Browse preview) and
   * closes with its X or Esc. Today is the one exception: on a wide surface it opens its first item
   * on its own (`readerDismissed` remembers an X/Esc until the next tab change).
   */
  const [paneOpen, setPaneOpen] = useState(() => Boolean(initialChannel));
  const [readerDismissed, setReaderDismissed] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [readerEl, setReaderEl] = useState<HTMLDivElement | null>(null);

  // A new request to show an Ask moves to Inbox (adjusted while rendering, not in an effect).
  const askSeq = openAsk?.seq;
  const [shownSeq, setShownSeq] = useState(askSeq);
  if (askSeq !== shownSeq) {
    setShownSeq(askSeq);
    if (askSeq !== undefined) {
      setRoute({ page: "view", view: { kind: "inbox" } });
      setPaneMode("reader");
      setPaneOpen(true);
    }
  }

  const [widths, setWidths] = useAutomationLayout(layout, onLayoutChange);
  const [bodyRef, body] = useElementSize<HTMLDivElement>();
  const dock = variant === "dock";
  const fit = surfaceFit(body.width);
  const overlay = fit.pane === "overlay";

  // One reading of "waiting" for every count and list (services/inbox-model).
  const waiting = waitingItems(state.drafts, state.results);
  const pending = pendingByAutomation(waiting);
  const attention = needsAttention(state.automations, state.runs);
  const inboxCount = waiting.length + waitingElsewhere.length + attention.length;
  // A dev build's `standby` session still posts DMs and lists channels.
  const slackConnected = state.slack?.state === "connected" || state.slack?.state === "standby";
  const openConnectors = onOpenConnectors ?? (() => undefined);

  const view = route.page === "view" ? route.view : null;
  const channelId = view?.kind === "channel" ? view.id : null;
  const channel = channelId ? state.automations.find((a) => a.id === channelId) : undefined;
  const editing = route.page === "edit" ? state.automations.find((a) => a.id === route.id) : undefined;

  const go = (next: SurfaceView) => {
    setTemplateError(null);
    setRoute({ page: "view", view: next });
    setChannelTab("open");
    setPaneOpen(false);
    setReaderDismissed(false);
    setComposing(false);
    setPaneMode("reader");
  };
  const toChannel = (id: string, mode: PaneMode = "settings") => {
    setRoute({ page: "view", view: { kind: "channel", id } });
    setChannelTab("open");
    setPaneMode(mode);
    setPaneOpen(mode === "settings");
  };
  /** The header's Settings button toggles: pressed again, it closes the pane. */
  const openSettings = () => {
    setComposing(false);
    if (paneOpen && paneMode === "settings") return closePane();
    setPaneMode("settings");
    setPaneOpen(true);
  };
  /** The composer opens over whatever the pane shows; closing it goes back to that. */
  const compose = () => setComposing(true);
  /** Closes the pane, whatever it shows. The open row stays selected, so opening it again is one press. */
  function closePane() {
    setComposing(false);
    setPaneMode("reader");
    setPaneOpen(false);
    setReaderDismissed(true);
  }

  const startTemplate = (template: AutomationTemplate) => {
    setTemplateError(null);
    if (!onCreateWithAgent) {
      setTemplateError("Open Code mode with a workspace first: the agent needs a pane to run in.");
      return;
    }
    void onCreateWithAgent(agentPromptFor(template.request)).then((error) => error && setTemplateError(error));
  };

  // The right pane: the composer over anything; otherwise Inbox's and a channel's reader or Settings.
  // In the Dock, one automation is its own page (16d), with no Settings pane beside it.
  const reads = view?.kind === "inbox" || view?.kind === "browse" || (!dock && Boolean(channel) && (channelTab !== "done" || paneMode === "settings"));
  const settingsShown = !dock && Boolean(channel) && paneMode === "settings" && !composing;
  // Closed until the user opens something into it; on a narrow host it then covers the feed.
  // In the Dock, New is its own page (16e), not the pane.
  // Today on a wide surface reads its first item without being asked (decided 2026-12-05).
  const autoRead = view?.kind === "inbox" && !dock && !overlay && !readerDismissed && waiting.length > 0;
  const paneShown = (composing && !dock) || ((paneOpen || autoRead) && reads);

  const paneRoom = body.width;
  const paneMax = overlay ? Math.max(PANE.min, paneRoom) : Math.min(PANE.max, computeSplitMax(paneRoom, FEED_MIN, PANE.min));
  const paneSize = clampSplitSize(widths.automationPaneWidth, {
    min: PANE.min,
    max: paneMax,
  });

  // Escape steps back one level; with nothing to step back from it is the host's (closing the panel).
  // 1 2 3 switch tabs while no text field has focus.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    const tabKey = TAB_KEYS[event.key];
    if (tabKey && !event.metaKey && !event.ctrlKey && !event.altKey && !target.closest("input, textarea, select, [contenteditable='true']")) {
      event.preventDefault();
      go({ kind: tabKey });
      return;
    }
    if (event.key !== "Escape") return;
    if (target.closest("input, textarea, select, details[open]")) return;
    let handled = true;
    if (composing) setComposing(false);
    else if (paneShown) closePane();
    else if (route.page === "edit") toChannel(route.id);
    else if (route.page === "new") go({ kind: "inbox" });
    else handled = false;
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const newButton = (
    <SplitButton icon={<MessageCirclePlus size={14} aria-hidden />} label="New automation" onClick={compose} menuLabel="More ways to create">
      <MenuLabel>Examples</MenuLabel>
      {TEMPLATES.map((t) => (
        <MenuItem key={t.id} icon={<TemplateIconView icon={t.icon} size={14} />} onSelect={() => startTemplate(t)}>
          {t.title}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuLabel>Build it yourself</MenuLabel>
      <MenuItem icon={<CalendarClock size={14} />} onSelect={() => setRoute({ page: "new", kind: "agent_prompt" })}>
        Scheduled prompt
      </MenuItem>
      <MenuItem icon={<GitPullRequest size={14} />} onSelect={() => setRoute({ page: "new", kind: "pr_review" })}>
        PR review
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Sparkles size={14} />} onSelect={() => go({ kind: "browse" })}>
        Browse examples
      </MenuItem>
    </SplitButton>
  );

  const dockNew = (
    <ResourceMenu className="au-dock-new" label="New automation" trigger={<Plus size={15} strokeWidth={1.75} aria-hidden />}>
      <MenuItem icon={<MessageCirclePlus size={14} />} onSelect={compose}>
        Describe it to an agent
      </MenuItem>
      <MenuSeparator />
      <MenuLabel>From an example</MenuLabel>
      {TEMPLATES.map((t) => (
        <MenuItem key={t.id} icon={<TemplateIconView icon={t.icon} size={14} />} onSelect={() => startTemplate(t)}>
          {t.title}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuLabel>Build it yourself</MenuLabel>
      <MenuItem icon={<CalendarClock size={14} />} onSelect={() => setRoute({ page: "new", kind: "agent_prompt" })}>
        Scheduled prompt
      </MenuItem>
      <MenuItem icon={<GitPullRequest size={14} />} onSelect={() => setRoute({ page: "new", kind: "pr_review" })}>
        PR review
      </MenuItem>
    </ResourceMenu>
  );

  const only = <T extends { automationId: string }>(items: T[], id: string | null) => (id ? items.filter((d) => d.automationId === id) : items);
  const feed = (id: string | null, show: "all" | "waiting" | "done" = "all") => (
    <InboxTab
      // A new request remounts the list, so it opens on that Ask whatever was open before.
      key={`${id ?? askSeq ?? "inbox"}:${show}`}
      initialSelectedId={id ? null : (openAsk?.id ?? null)}
      drafts={only(state.drafts, id) as AutomationDraft[]}
      results={only(state.results, id) as AutomationDraft[]}
      sent={only(state.sent, id) as AutomationDraft[]}
      answered={only(state.answered, id) as AutomationDraft[]}
      automations={state.automations}
      client={client}
      loaded={state.loaded}
      runs={only(state.runs, id)}
      projects={projects}
      readerTarget={readerEl}
      hideReader={composing || settingsShown}
      show={show}
      onOpenItem={() => setPaneOpen(true)}
      readerOpen={paneShown && !composing && !settingsShown}
      quiet={dock}
      onOpenAutomation={(id) => go({ kind: "channel", id })}
    />
  );

  const notices = (
    <>
      {state.error ? (
        <p className="au-error" role="alert">
          Could not load automations: {state.error}{" "}
          <button type="button" className="au-link" onClick={() => void state.refresh()}>
            Retry
          </button>
        </p>
      ) : null}
      {templateError ? (
        <p className="au-error" role="alert">
          {templateError}
        </p>
      ) : null}
    </>
  );

  const scroll = (children: ReactNode, form = false) => (
    <div className="au-main-scroll">
      <div className={form ? "au-main-inner au-main-inner--form" : "au-main-inner"}>{children}</div>
    </div>
  );

  const middle = () => {
    if (dock && composing) {
      return (
        <DockNew
          host={agentWatch}
          onCreateWithAgent={onCreateWithAgent}
          automations={state.automations}
          client={client}
          watch={watch}
          onWatch={setWatch}
          onBack={() => setComposing(false)}
          onOpen={(id) => {
            setWatch(null);
            go({ kind: "channel", id });
          }}
        />
      );
    }
    if (route.page === "new") {
      const prompt = route.kind === "agent_prompt";
      return scroll(
        <>
          <h1 className="au-page-title">{prompt ? "New scheduled prompt" : "New PR review"}</h1>
          {prompt ? (
            <ScheduledPromptForm
              client={client}
              presets={state.presets}
              accounts={state.ghAccounts}
              projects={projects}
              slackConnected={slackConnected}
              onSaved={(a) => toChannel(a.id)}
              onCancel={() => go({ kind: "inbox" })}
            />
          ) : (
            <PrReviewForm
              client={client}
              presets={state.presets}
              accounts={state.ghAccounts}
              projects={projects}
              onSaved={(a) => toChannel(a.id)}
              onCancel={() => go({ kind: "inbox" })}
            />
          )}
        </>,
        true,
      );
    }
    if (route.page === "edit") {
      if (!editing)
        return scroll(state.loaded ? <p className="au-note">This automation no longer exists.</p> : <SkeletonDetail label="Loading automation" />, true);
      const back = () => toChannel(editing.id);
      return scroll(
        <>
          <h1 className="au-page-title">Edit “{editing.name}”</h1>
          {editing.actionKind === "agent_prompt" ? (
            <ScheduledPromptForm
              client={client}
              presets={state.presets}
              accounts={state.ghAccounts}
              projects={projects}
              slackConnected={slackConnected}
              initial={editing}
              onSaved={back}
              onCancel={back}
            />
          ) : (
            <PrReviewForm
              client={client}
              presets={state.presets}
              accounts={state.ghAccounts}
              projects={projects}
              initial={editing}
              onSaved={back}
              onCancel={back}
            />
          )}
        </>,
        true,
      );
    }
    if (channelId) {
      // Deleted elsewhere, or not loaded yet: say so instead of showing a stale channel.
      if (!channel) {
        return scroll(
          <>
            {state.loaded ? <p className="au-note">This automation no longer exists.</p> : <SkeletonDetail label="Loading automation" />}
            {state.loaded ? (
              <button type="button" className="rs-button" onClick={() => go({ kind: "all" })}>
                Back to automations
              </button>
            ) : null}
          </>,
        );
      }
      if (dock) {
        return (
          <DockAutomation
            automation={channel}
            runs={state.runs}
            drafts={state.drafts}
            results={state.results}
            presets={state.presets}
            client={client}
            projects={projects}
            onBack={() => go({ kind: "all" })}
            onEdit={() => setRoute({ page: "edit", id: channel.id })}
            onDeleted={() => go({ kind: "all" })}
          />
        );
      }
      const waitingCount = pending.get(channel.id) ?? 0;
      return (
        <>
          <ChannelHeader
            automation={channel}
            client={client}
            settingsOpen={settingsShown}
            onOpenSettings={openSettings}
            leading={
              <button
                type="button"
                className="rs-icon-button au-dock-back"
                aria-label="Back to automations"
                title="Automations"
                onClick={() => go({ kind: "all" })}
              >
                <ChevronLeft size={15} strokeWidth={1.75} aria-hidden />
              </button>
            }
          />
          <div className="au-ctabs">
            <ResourceTabs
              label="Channel views"
              value={channelTab}
              onChange={setChannelTab}
              tabs={[
                { id: "open", label: "Open" },
                { id: "waiting", label: "Waiting on you", count: waitingCount },
                { id: "done", label: "Done" },
              ]}
            />
          </div>
          {scroll(
            <>
              {notices}
              {feed(channel.id, CHANNEL_SHOW[channelTab])}
            </>,
          )}
          {channel.actionKind === "pr_review" ? (
            <div className="au-composer">
              <ReviewNowSection automation={channel} client={client} runs={state.runs} />
            </div>
          ) : null}
        </>
      );
    }
    const kind = view?.kind === "channel" || !view ? "inbox" : view.kind;
    const body =
      kind === "browse" ? (
        <BrowseTab
          onUseTemplate={startTemplate}
          onNewForm={(k) => setRoute({ page: "new", kind: k })}
          previewTarget={composing ? null : readerEl}
          onOpenPreview={() => setPaneOpen(true)}
        />
      ) : kind === "sent" ? (
        feed(null, "done")
      ) : kind === "all" || (state.loaded && state.automations.length === 0 && waitingElsewhere.length === 0) ? (
        <InstalledTab
          automations={state.automations}
          runs={state.runs}
          drafts={state.drafts}
          loaded={state.loaded}
          client={client}
          onOpen={(id) => go({ kind: "channel", id })}
          onBrowse={() => go({ kind: "browse" })}
          onDescribe={compose}
          quiet={dock}
        />
      ) : (
        <>
          {waitingElsewhere.length > 0 ? (
            <ul className="au-elsewhere" aria-label="Waiting elsewhere">
              {waitingElsewhere.map((item) => (
                <li key={item.id}>
                  <button type="button" className="au-elsewhere-row" onClick={item.onOpen}>
                    <span className="au-elsewhere-source">{item.source}</span>
                    <span className="au-elsewhere-title">{item.title}</span>
                    <span className="au-elsewhere-line">{item.line}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {feed(null, dock ? "waiting" : "all")}
        </>
      );
    return scroll(
      <>
        {notices}
        {body}
      </>,
    );
  };

  const pane = (): ReactNode => {
    if (composing && !dock) {
      return (
        <div className="au-pane-scroll">
          <CreateWithAgent onCreateWithAgent={onCreateWithAgent} onClose={() => setComposing(false)} />
        </div>
      );
    }
    if (channel && settingsShown) {
      return (
        <div className="au-pane-scroll">
          <AutomationDetail
            variant="pane"
            automation={channel}
            runs={state.runs}
            drafts={state.drafts}
            results={state.results}
            presets={state.presets}
            slack={state.slack}
            client={client}
            onEdit={() => setRoute({ page: "edit", id: channel.id })}
            onDeleted={() => go({ kind: "all" })}
            onOpenConnectors={openConnectors}
            projects={projects}
          />
        </div>
      );
    }
    return null;
  };
  const paneContent = pane();
  const paneTitle = composing ? "New automation" : settingsShown ? "Settings" : view?.kind === "browse" ? "Preview" : "Thread";
  const paneSub = composing || settingsShown ? null : channel ? `#${channel.name}` : view?.kind === "inbox" ? "Today" : null;
  const routeKey = route.page === "view" ? `${route.view.kind}:${channelId ?? ""}:${channelTab}` : `${route.page}`;

  const tab: Tab = route.page !== "view" ? "all" : view?.kind === "sent" ? "sent" : view?.kind === "inbox" ? "inbox" : "all";
  // The Dock's own page (one automation, New) brings its own back header in place of the tabs.
  const barShown = !dock || (route.page === "view" && !channelId && !composing);
  const bar = barShown ? (
    <header className="au-bar">
      {dock ? null : <span className="au-bar-title">Automations</span>}
      <ResourceTabs
        label="Automation views"
        value={tab}
        onChange={(next) => go({ kind: next })}
        tabs={[
          { id: "inbox", label: "Today", count: inboxCount },
          { id: "all", label: "Automations" },
          { id: "sent", label: "History" },
        ]}
      />
      <span className="au-bar-sp" />
      {dock ? (
        dockNew
      ) : (
        <>
          {newButton}
          {onOpenConnectors ? (
            <button type="button" className="rs-icon-button" aria-label="Connectors" title="Connectors" onClick={onOpenConnectors}>
              <Plug size={15} strokeWidth={1.75} aria-hidden />
            </button>
          ) : null}
          <button type="button" className="rs-icon-button" aria-label="Close automations" title="Close" onClick={onClose}>
            <X size={15} strokeWidth={1.75} aria-hidden />
          </button>
        </>
      )}
    </header>
  ) : null;

  return (
    <div className="ws-body au-body">
      <div className="ws-column au-column rs-surface au-shell" onKeyDown={onKeyDown} data-pane={fit.pane} data-variant={dock ? "dock" : undefined}>
        {bar}
        <div className="au-stage" ref={bodyRef}>
          <main className="au-main" aria-label="Automation feed">
            <AutomationBoundary region="feed" resetKey={routeKey}>
              {middle()}
            </AutomationBoundary>
          </main>

          {paneShown ? (
            <>
              {overlay ? null : (
                <SplitHandle
                  orientation="vertical"
                  /* The pane is AFTER this seam: pulling left, into the feed, widens it. */
                  sizes="after"
                  size={paneSize}
                  min={PANE.min}
                  max={paneMax}
                  defaultSize={DEFAULT_LAYOUT.automationPaneWidth}
                  label="Resize automation pane"
                  onResize={(next) => setWidths({ automationPaneWidth: next })}
                />
              )}
              <aside
                className="au-shell-slot au-pane"
                data-overlay={overlay || undefined}
                style={{
                  width: overlay ? Math.min(paneSize, Math.max(0, paneRoom)) || undefined : paneSize,
                }}
                aria-label="Automation pane"
              >
                <header className="au-pane-bar">
                  <h2 className="au-pane-title">{paneTitle}</h2>
                  {paneSub ? <span className="au-pane-sub">{paneSub}</span> : null}
                  <button
                    type="button"
                    className="rs-icon-button au-pane-x"
                    aria-label={composing ? "Close the composer" : "Close pane"}
                    title="Close (Esc)"
                    onClick={composing ? () => setComposing(false) : closePane}
                  >
                    <X size={15} strokeWidth={1.75} aria-hidden />
                  </button>
                </header>
                <AutomationBoundary region="pane" resetKey={`${routeKey}:${paneMode}:${composing}`}>
                  {paneContent}
                </AutomationBoundary>
                {/* Inbox reads its open item into this node; it stays mounted so the item keeps its state. */}
                <div className="au-pane-scroll au-pane-reader" ref={setReaderEl} hidden={paneContent !== null} />
              </aside>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
