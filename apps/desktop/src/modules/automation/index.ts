/**
 * Automations' public face. A host (the workspace shell for Code and Chat, Canvas, anything later)
 * imports from here, never from inside the module: what is exported is the contract, the rest may
 * move. See AGENTS.md › Hosting.
 */
export { AutomationPanel } from "./containers/AutomationPanel";
export type { AutomationPanelProps } from "./containers/AutomationPanel";
export { AutomationSurface } from "./components/AutomationSurface";
export type { AutomationSurfaceProps, WaitingElsewhere } from "./components/AutomationSurface";
export { AutomationNavRow } from "./components/AutomationNavRow";
export { usePendingDraftCount, usePendingDrafts } from "./hooks/usePendingDraftCount";
export { isAsk, pendingByAutomation, waitingItems, waitsForYou } from "./services/inbox-model";
export { surfaceFit } from "./services/surface-fit";
export { createTauriAutomationClient, subscribeToAutomationChanges } from "./services/automation-api";
export { clearOpenAskRequest, openAskRequest, requestOpenAsk, subscribeToOpenAskRequest } from "./services/open-ask-request";
export type { OpenAskRequest } from "./services/open-ask-request";
export type { AutomationClient, AutomationDraft, AutomationProject, Subscribe } from "./services/automation-api";

/**
 * The pieces the Canvas Dock's own frame (codecanvas › dock/apps/DockAutomationView) builds its
 * lists and detail pages from. The Dock draws the frame; every card, page and rule stays here.
 */
export { useAutomation } from "./hooks/useAutomation";
export type { AutomationState } from "./hooks/useAutomation";
export { AskCard, AnsweredAsks, answeredLine } from "./components/AskCard";
export { DraftCard } from "./components/DraftCard";
export { ResultCard } from "./components/ResultCard";
export { RunThread } from "./components/RunThread";
export { ReviewRoom } from "./components/ReviewRoom";
export { SentReviews } from "./components/SentReviews";
export { OutboxToast } from "./components/OutboxToast";
export { BuildAutomation } from "./components/BuildAutomation";
export { DockAutomation } from "./components/DockAutomation";
export { PrReviewForm, ScheduledPromptForm } from "./components/AutomationForms";
export { RunningLine } from "./components/RunningNow";
export { NeedsAttention } from "./components/NeedsAttention";
export { TriggerIcon } from "./components/InstalledTab";
export { useSlackChannelNames } from "./hooks/useSlackChannelNames";
export { useSlackUserNames } from "./hooks/useSlackUserNames";
export {
  latestReviewRounds,
  needsAttention,
  newerRuns,
  previewLine,
  requesterLabel,
  reviewRoomKey,
  rowStatus,
  shortPr,
  waitingRequests,
  wasDelivered,
} from "./services/inbox-model";
export { applyListView, lastRunOf, relativeDay, rowNext, triggerOf, upNext, type TriggerKind } from "./services/automation-list";
export { formatShortWhen, formatWhen } from "./services/format";
export { agentPromptFor } from "./services/templates";
export type { Automation, AutomationRun } from "./services/automation-api";
