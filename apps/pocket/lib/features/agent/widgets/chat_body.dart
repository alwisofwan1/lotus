import 'package:flutter/material.dart';

import '../../../data/agent_repository.dart';
import '../../../data/live_conversation.dart';
import '../../../data/transcript_pager.dart';
import '../../../models/cell.dart';
import '../../../models/conversation.dart';
import '../../../models/permission.dart';
import '../../../models/runner_family.dart';
import 'plan_limit_card.dart';
import '../agent_activity.dart';
import '../../shared/refreshable.dart';
import '../chat_transcript.dart';
import '../question_flow.dart';
import '../pending_dispatch.dart';
import '../../../data/agent_outcome.dart';
import 'agent_notices.dart';
import 'chat_view.dart';
import 'changes_sheet.dart';
import 'permission_card.dart';

/// Chat, in whichever of its three states this cell is in.
///
/// Answers *what belongs in the body right now*; the page keeps the verbs. It is given
/// values, not collaborators, so nothing here can dispatch on its own (ADR-13 no. 1).
class ChatBody extends StatelessWidget {
  const ChatBody({
    required this.cell,
    required this.view,
    required this.live,
    required this.pending,
    required this.onReload,
    required this.onRetry,
    required this.onOpenTerminal,
    this.onRestart,
    this.onSwitchPlanModel,
    this.onPlanResetReminder,
    required this.onAnswer,
    this.onTypeNext,
    this.onQuote,
    required this.pager,
    this.onShowDiff,
    super.key,
  });

  /// Opens one file's diff. Null when the host cannot serve one, and the file rows are
  /// then plain text rather than a control the machine could not honour.
  final void Function(String path)? onShowDiff;

  /// Asks for the keyboard, after a choice that ends the question and expects the next thing
  /// to be typed — the terminal's own `Type something.` and `Chat about this`.
  final VoidCallback? onTypeNext;

  /// Quotes a reply, or a run selected inside one, into the composer — **unsent**.
  ///
  /// Writes only into a text field the operator still has to send, so nothing on this
  /// path can dispatch. Same door as the palette and terminal selection (`prefill`).
  final void Function(String text)? onQuote;

  final Cell cell;
  final VoidCallback? onRestart;
  final VoidCallback? onSwitchPlanModel;
  final Future<bool> Function(DateTime)? onPlanResetReminder;

  /// Null before the first load resolves — nothing is drawn rather than a spinner,
  /// because the header above already says what this cell is doing.
  final AgentView? view;

  final LiveConversation live;

  /// Sentences the operator sent that the host has not echoed back yet, still filtered
  /// against the live prompts by the caller's own settling rule.
  final List<PendingDispatch> pending;

  /// Retries the initial load — the failure state's only action.
  /// Re-reads this agent. Awaitable because it is now also what a pull-to-refresh
  /// runs, and an indicator that hides before the read lands teaches the operator that
  /// pulling does nothing. `AgentPage._load` already returned a future; only the type
  /// here was throwing it away.
  final Future<void> Function() onReload;

  /// Walks this cell's transcript backwards as the operator scrolls up (Fase 3).
  ///
  /// A collaborator, which this widget otherwise avoids — but the rule it is avoiding is
  /// about **mutation**: nothing here may dispatch on its own (ADR-13 no. 1). A pager only
  /// reads, and [live] is already a collaborator held for the same kind of reason.
  final TranscriptPager pager;

  final void Function(PendingDispatch dispatch) onRetry;
  final VoidCallback onOpenTerminal;

  /// Sends a permission answer as its printed digit (ADR-8).
  final void Function(PromptOption option) onAnswer;

  @override
  Widget build(BuildContext context) {
    if (cell.stopped) {
      return AgentStopped(cell: cell, onOpenTerminal: onOpenTerminal, onRestart: onRestart);
    }
    final current = view;
    if (current == null) return const SizedBox.shrink();
    // `That machine is asleep.` — the one screen in the app where the operator is most
    // certain to try pulling, because the sentence itself invites asking again. The
    // `TRY AGAIN` button stays: a gesture with no visible control is a gesture only
    // people who already expect it will find.
    if (current.isFailed) {
      return Refreshable.fill(
        onRefresh: onReload,
        child: AgentFailure(failure: current.failure, onRetry: onReload),
      );
    }
    final limit = _limitCard();
    if (!current.chatAvailable) {
      return Refreshable(
        onRefresh: onReload,
        child: Column(children: [
          ?limit,
          Expanded(child: TerminalOnlyNotice(
            cell: cell,
            reason: current.blocked!,
            onOpenTerminal: onOpenTerminal,
          )),
        ]),
      );
    }

    // Rebuilt from the live store on every step, rather than from the snapshot the page
    // happened to open with. `ChatTranscript.ofTurns` stays the single place that decides
    // what a line is — the source moved twice now, the rules did not.
    return ListenableBuilder(
      listenable: live,
      builder: (context, _) {
        // Asked for **this** cell by name. The store holds the pager's whole reachable
        // window, so a page that reads "whatever is current" would render its
        // neighbour's steps under its own agent's name (`issues/12`).
        final turns = live.turnsFor(cell.ref);
        final prompts = live.promptsFor(cell.ref);
        final interaction = _footer(current, turns);
        final choices = choicesFor(turns, current.permission);
        final outcome = cell.isIdle ? AgentOutcome.ofTurns(turns) : null;
        return ChatView(
          transcript: _transcriptOf(turns),
          onOpenTerminal: onOpenTerminal,
          onRefresh: onReload,
          onQuote: onQuote,
          onLoadOlder: () => pager.loadOlder(cell.ref, live, from: view?.transcript?.oldestCursor),
          // The silence the host cannot report: the pipeline works, this pane has nothing in
          // it yet. Common after a desktop restart, and otherwise the same blank page as a
          // broken install.
          emptyNote: 'Nothing recorded for this agent yet. '
              'Steps and replies land here as they happen.',
          // Only at the cap. Below it nothing was dropped, so there is no edge to state.
          historyEdgeAt: live.atHistoryEdge(cell.ref) ? live.partsHeld(cell.ref) : null,
          pending: pending.where((p) => !p.settledBy(prompts)).toList(),
          // The fleet is the authority (ADR-8): asking is waiting, idle is finished even
          // before the closing hook lands.
          turns: turns,
          working: !cell.needsInput && !cell.isIdle && (turns.lastOrNull?.isOpen ?? false),
          ending: _ending(turns),
          live: liveLabel(cell),
          onRetry: onRetry,
          footer: limit == null ? interaction : Column(
            children: [?interaction, limit],
          ),
          // Settled here first, then sent: the runner writes its own record of the answer only
          // after the keystroke lands, and a card that waited for it had the operator tapping
          // twice. `LiveConversation.settleQuestion` is this app's `resolving`.
          onAnswerQuestion: answerer(
            turns,
            (option) {
              live.settleQuestion(cell.ref, option.label);
              onAnswer(option);
            },
            choices: choices,
            onHandover: onTypeNext,
          ),
          questionChoices: choices,
          // The ring's account is about a *turn*, so it needs the fleet to say the turn
          // is over. Git's account is about the *disk*, which is true whatever the turn
          // is doing.
          outcome: outcome,
          result: current.result,
          onOpenChanges: () => showChangesSheet(
            context,
            outcome: outcome,
            result: current.result,
            onShowDiff: (current.result?.knowsChanges ?? false) ? onShowDiff : null,
          ),
        );
      },
    );
  }

  /// The last transcript built, and the turns it was built from.
  ///
  /// The live store notifies for every cell it holds, so most rebuilds here bring the same
  /// [Turn] objects back; they get the same transcript, and Chat skips laying it out again.
  static (List<Turn>, ChatTranscript)? _lastTranscript;

  static ChatTranscript _transcriptOf(List<Turn> turns) {
    final last = _lastTranscript;
    if (last != null && last.$1.length == turns.length) {
      var same = true;
      for (var i = 0; i < turns.length && same; i++) {
        same = identical(last.$1[i], turns[i]);
      }
      if (same) return last.$2;
    }
    final made = ChatTranscript.ofTurns(turns);
    _lastTranscript = (turns, made);
    return made;
  }

  /// Whether the foot of Chat may describe what was left behind.
  ///
  /// Idle, or **unknown** — the common case: Codex never reports a turn, and a Claude cell
  /// whose hooks do not reach it reports none either. Never for a running or waiting cell.
  bool _ending(List<Turn> turns) => turns.isNotEmpty && cell.isIdle && !cell.needsInput;

  Widget? _limitCard() {
    final usage = cell.usage;
    if (usage == null || usage.status != 'rejected') return null;
    return PlanLimitCard(
      key: ValueKey(cell.ref),
      agent: cell.title,
      provider: RunnerFamily.of(cell.agentType).displayName ?? cell.runner,
      usage: usage,
      onSwitchModel: onSwitchPlanModel,
      onNotify: onPlanResetReminder,
    );
  }

  static bool settled(Cell cell) => cell.isIdle || !cell.turnKnown;

  /// The one slot in Chat that answers *what now*. A question the agent is asking wins;
  /// otherwise, once it has stopped and the ring ends on its `stop`, what it left behind
  /// (`AgentOutcome`). Idle is read from the fleet, not inferred from the ring.
  Widget? _footer(AgentView current, List<Turn> turns) => footer(
        current.permission,
        questionOpen: asking(turns) || namedOnScreen(turns, current.permission),
        onAnswer: onAnswer,
        onOpenTerminal: onOpenTerminal,
      );

  /// One interaction on screen, never two.
  ///
  /// A question is drawn in the flow, so this slot holds a permission and nothing while a
  /// question is open (else a second card apologises that options could not be named).
  /// Static so the choice can be read on its own.
  static Widget? footer(
    PermissionSnapshot? permission, {
    required bool questionOpen,
    required void Function(PromptOption option) onAnswer,
    required VoidCallback onOpenTerminal,
  }) {
    if (questionOpen || permission == null) return null;
    if (!permission.awaiting) {
      final resolution = permission.resolution;
      if (resolution == null) return null;
      return Builder(builder: (context) {
        final time = TimeOfDay.fromDateTime(resolution.at).format(context);
        final decision = resolution.allowed ? 'Allowed' : 'Denied';
        return Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: Text('$decision on ${resolution.device} · $time'),
        );
      });
    }
    return PermissionCard(
      snapshot: permission,
      onAnswer: onAnswer,
      onOpenTerminal: onOpenTerminal,
    );
  }
}
