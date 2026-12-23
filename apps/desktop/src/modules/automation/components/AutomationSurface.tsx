"use client";

import { MessageCirclePlus, Plug, Plus, X } from "lucide-react";
import { useState, type KeyboardEvent, type ReactNode } from "react";

import { ResourceTabs, SkeletonDetail } from "@/components/resource/resource-kit";
import { SplitHandle } from "@/modules/workspace-shell/components/SplitHandle";
import { useElementSize } from "@/modules/workspace-shell/hooks/useElementSize";
import { DEFAULT_LAYOUT, LAYOUT_BOUNDS, type ShellLayoutPreferences } from "@/modules/workspace-shell/services/layout-preferences";
import { clampSplitSize, computeSplitMax } from "@/modules/workspace-shell/services/split-sizing";

import "@/styles/automation.css";

import { useAutomation } from "../hooks/useAutomation";
import { useAutomationLayout, type AutomationWidths } from "../hooks/useAutomationLayout";
import type { AutomationClient, AutomationDraft, AutomationProject, Subscribe } from "../services/automation-api";
import { needsAttention, waitingItems } from "../services/inbox-model";
import type { OpenAskRequest } from "../services/open-ask-request";
import { FEED_MIN, surfaceFit } from "../services/surface-fit";
import { agentPromptFor } from "../services/templates";
import { OutboxToast } from "./OutboxToast";
import { BuildAutomation } from "./BuildAutomation";
import { AutomationBoundary } from "./AutomationBoundary";
import { AutomationDetail } from "./AutomationDetail";
import { DockAutomation } from "./DockAutomation";
import { PrReviewForm, ScheduledPromptForm } from "./AutomationForms";
import { InboxTab } from "./InboxTab";
import { InstalledTab } from "./InstalledTab";
import { LotusBotAutomation } from "./LotusBotAutomation";
import { lotusBotSentence } from "../services/lotusbot-kinds";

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
  /**
   * Opens an agent pane with this prompt; resolves to why not. Only for the builder's "Open in an
   * agent pane instead". Absent when there is nowhere to open one.
   */
  onCreateWithAgent?: (prompt: string) => Promise<string | null>;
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
export type SurfaceView = { kind: "inbox" } | { kind: "sent" } | { kind: "all" } | { kind: "channel"; id: string };
type Route = { page: "view"; view: SurfaceView } | { page: "new"; kind: "agent_prompt" | "pr_review" };
/** What the right pane shows in Inbox and in a channel: the open item, or the channel's Settings. */

const PANE = LAYOUT_BOUNDS.automationPaneWidth;

/** The three tabs of the top bar; every view and page belongs to one of them. */
type Tab = "inbox" | "all" | "sent";
const TAB_KEYS: Record<string, Tab> = { "1": "inbox", "2": "all", "3": "sent" };

export function AutomationSurface({
  client,
  subscribe,
  onClose,
  onCreateWithAgent,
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
  /** New automation is open: the builder, in the main area. */
  const [composing, setComposing] = useState(false);
  /**
   * The right pane opens on a user action (a row's click or Enter) and
   * closes with its X or Esc. Today is the one exception: on a wide surface it opens its first item
   * on its own (`readerDismissed` remembers an X/Esc until the next tab change).
   */
  const [paneOpen, setPaneOpen] = useState(false);
  const [readerDismissed, setReaderDismissed] = useState(false);
  const [readerEl, setReaderEl] = useState<HTMLDivElement | null>(null);

  // A new request to show an Ask moves to Inbox (adjusted while rendering, not in an effect).
  const askSeq = openAsk?.seq;
  const [shownSeq, setShownSeq] = useState(askSeq);
  if (askSeq !== shownSeq) {
    setShownSeq(askSeq);
    if (askSeq !== undefined) {
      setRoute({ page: "view", view: { kind: "inbox" } });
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
  const attention = needsAttention(state.automations, state.runs);
  const inboxCount = waiting.length + waitingElsewhere.length + attention.length;
  // A dev build's `standby` session still posts DMs and lists channels.
  const slackConnected = state.slack?.state === "connected" || state.slack?.state === "standby";
  const openConnectors = onOpenConnectors ?? (() => undefined);

  const view = route.page === "view" ? route.view : null;
  const channelId = view?.kind === "channel" ? view.id : null;
  const channel = channelId ? state.automations.find((a) => a.id === channelId) : undefined;

  const go = (next: SurfaceView) => {
    setRoute({ page: "view", view: next });
    setPaneOpen(false);
    setReaderDismissed(false);
    setComposing(false);
  };
  const toChannel = (id: string) => go({ kind: "channel", id });
  /** New automation: the builder in the main area, over whatever was there; closing goes back to it. */
  const compose = () => setComposing(true);
  /** Closes the pane, whatever it shows. The open row stays selected, so opening it again is one press. */
  function closePane() {
    setComposing(false);
    setPaneOpen(false);
    setReaderDismissed(true);
  }

  // The right pane: Today's reader. One automation is its own page (setup beside activity), and
  // New is built in the main area, so neither uses the pane.
  const reads = view?.kind === "inbox";
  // Closed until the user opens something into it; on a narrow host it then covers the feed.
  // Today on a wide surface reads its first item without being asked (decided 2026-12-05).
  const autoRead = view?.kind === "inbox" && !dock && !overlay && !readerDismissed && waiting.length > 0;
  const paneShown = !composing && (paneOpen || autoRead) && reads;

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
    else if (route.page === "new") go({ kind: "inbox" });
    else handled = false;
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
  };

  // One way in (redesign › 8a): the builder, with its templates and the forms under it.
  const newButton = (
    <button type="button" className="rs-button au-new" onClick={compose}>
      <MessageCirclePlus size={14} aria-hidden />
      New automation
    </button>
  );
  const dockNew = (
    <button type="button" className="rs-icon-button au-dock-new" aria-label="New automation" title="New automation" onClick={compose}>
      <Plus size={15} strokeWidth={1.75} aria-hidden />
    </button>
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
      hideReader={composing}
      show={show}
      onOpenItem={() => setPaneOpen(true)}
      readerOpen={paneShown && !composing}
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
    </>
  );

  const scroll = (children: ReactNode, width: boolean | "page" = false) => (
    <div className="au-main-scroll">
      <div className={width === "page" ? "au-main-inner au-main-inner--page" : width ? "au-main-inner au-main-inner--form" : "au-main-inner"}>{children}</div>
    </div>
  );

  const middle = () => {
    if (composing) {
      return scroll(
        <BuildAutomation
          client={client}
          presets={state.presets}
          accounts={state.ghAccounts}
          onClose={() => setComposing(false)}
          onOpenInPane={onCreateWithAgent ? (request) => onCreateWithAgent(agentPromptFor(request)) : undefined}
          onManual={(kind) => {
            setComposing(false);
            setRoute({ page: "new", kind });
          }}
          onSaved={(saved) => {
            setComposing(false);
            go({ kind: "channel", id: saved.id });
          }}
        />,
        "page",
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
      if (lotusBotSentence(channel)) {
        return scroll(
          <>
            {notices}
            <LotusBotAutomation automation={channel} runs={state.runs} client={client} onBack={() => go({ kind: "all" })} />
          </>,
          "page",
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
            accounts={state.ghAccounts}
            slackConnected={slackConnected}
            onBack={() => go({ kind: "all" })}
            onDeleted={() => go({ kind: "all" })}
          />
        );
      }
      return scroll(
        <>
          {notices}
          <AutomationDetail
            automation={channel}
            runs={state.runs}
            drafts={state.drafts}
            results={state.results}
            sent={state.sent}
            presets={state.presets}
            accounts={state.ghAccounts}
            slack={state.slack}
            client={client}
            onBack={() => go({ kind: "all" })}
            onDeleted={() => go({ kind: "all" })}
            onOpenConnectors={openConnectors}
            projects={projects}
          />
        </>,
        "page",
      );
    }
    const kind = view?.kind === "channel" || !view ? "inbox" : view.kind;
    const body =
      kind === "sent" ? (
        feed(null, "done")
      ) : kind === "all" || (state.loaded && state.automations.length === 0 && waitingElsewhere.length === 0) ? (
        <InstalledTab
          automations={state.automations}
          runs={state.runs}
          drafts={state.drafts}
          loaded={state.loaded}
          client={client}
          onOpen={(id) => go({ kind: "channel", id })}
          onDescribe={compose}
          presets={state.presets}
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

  const paneTitle = "Thread";
  const paneSub = view?.kind === "inbox" ? "Today" : null;
  const routeKey = route.page === "view" ? `${route.view.kind}:${channelId ?? ""}` : `${route.page}`;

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
          <OutboxToast client={client} held={state.held} heldItems={state.heldItems} />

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
                    aria-label="Close pane"
                    title="Close (Esc)"
                    onClick={closePane}
                  >
                    <X size={15} strokeWidth={1.75} aria-hidden />
                  </button>
                </header>
                {/* Inbox reads its open item into this node; it stays mounted so the item keeps its state. */}
                <div className="au-pane-scroll au-pane-reader" ref={setReaderEl} />
              </aside>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
