import 'dart:async';

import 'package:flutter/material.dart';

import '../../data/agent_repository.dart';
import '../../data/mutation_outcome.dart';
import '../../models/approval.dart';
import '../../models/cell.dart';
import '../../models/permission.dart';
import '../../models/host_id.dart';
import 'cell_actions.dart';
import 'mutation_notice.dart';
import 'tactile.dart';

/// The three things a screen can do to an agent, and the sentence each leaves behind.
/// The screen owns which project is shown; this owns how a mutation is spelled (biometric
/// reason, notice, haptic), written once. Copy lives in `features/` (ADR-13 no. 1).
class AgentMutations {
  const AgentMutations(this.agents);

  final AgentRepository agents;

  /// These mutations as a drawer's handler set, already gated, so no screen can skip the notice
  /// or reword the reason. [onDispatchHere] is not owned here (it only aims the composer);
  /// null where the composer already targets this agent.
  CellActionHandlers handlers(
    BuildContext context, {
    void Function(Cell cell)? onDispatchHere,
  }) =>
      CellActionHandlers(
        canClose: (cell) => agents.canCloseOn(cell.host),
        onStop: (cell) => unawaited(stop(context, cell)),
        onClose: (cell) => unawaited(close(context, cell)),
        onDispatchHere: onDispatchHere,
      );

  /// Starts an agent. The reason names runner and posture: the pair being approved in the OS
  /// prompt that cannot be changed afterwards (ADR-8). Answers whether it took.
  Future<bool> start(
    BuildContext context, {
    required HostId host,
    required String provider,
    required String label,
    String? runnerId,
    String? workspaceId,
    String? initialPrompt,
    String? permissionMode,
    String? permissionLabel,
    String? model,
    String? effort,
    String? profileId,
    bool? tui,
  }) async {
    // The operator's own word for the stop, not its id — this sentence is read inside the OS
    // prompt, and `acceptEdits` is not a word anyone chose. Printed only when the choice was
    // moved off where the runner rests: a resting posture is not news, and a prompt that
    // recites every default trains the eye to skip the one line that ever varies.
    final posture = permissionLabel == null ? '' : ' set to $permissionLabel';
    final outcome = await agents.spawn(
      host: host,
      provider: provider,
      runnerId: runnerId,
      workspaceId: workspaceId,
      initialPrompt: initialPrompt,
      permissionMode: permissionMode,
      model: model,
      effort: effort,
      profileId: profileId,
      tui: tui,
      // The operator's own word for the runner, not its id: `acme`, not
      // `custom-acme`. This sentence is read inside the OS prompt, where nothing
      // else says what is about to be launched. The model rides along when one was
      // chosen, because it is the other fact about this cell that cannot change later.
      reason: 'Start a $label agent${model == null ? '' : ' on $model'}$posture${tui == false ? ' with no terminal' : ''}',
    );
    if (outcome.succeeded) Tactile.sent();
    if (!context.mounted) return outcome.succeeded;
    final messenger = ScaffoldMessenger.maybeOf(context);
    if (outcome.succeeded || outcome is MutationRefused) {
      final notice = outcome.succeeded
          ? 'Starting a $label agent. It appears here when the machine has it.'
          : noticeFor(outcome, agent: label);
      if (notice != null) messenger?.showSnackBar(SnackBar(content: Text(notice)));
      return outcome.succeeded;
    }
    // A start failure is one inverted snackbar with one way out (`DESIGN.md` §8). The
    // runner stands in for a name: there is no cell yet.
    Future<void> again() async {
      if (!context.mounted) return;
      await start(context, host: host, provider: provider, label: label, runnerId: runnerId,
          workspaceId: workspaceId, initialPrompt: initialPrompt, permissionMode: permissionMode,
          permissionLabel: permissionLabel, model: model, effort: effort, profileId: profileId, tui: tui);
    }

    messenger?.showSnackBar(SnackBar(
      content: Text('Could not start a $label agent. ${noticeFor(outcome, agent: label) ?? ''}'.trim()),
      action: SnackBarAction(label: 'Try again', onPressed: () => unawaited(again())),
    ));
    return false;
  }

  /// Sends the composer's words to [target]. Returns whether they are accounted for: the agent
  /// page says yes even for a refusal (it stays in the transcript with a retry); Home has no
  /// transcript, so a failure hands the text back to the composer.
  Future<bool> dispatch(BuildContext context, Cell target, String text) async {
    final outcome = await agents.dispatch(
      target.ref,
      text,
      // Read by the operator inside the OS biometric prompt, so it names the agent
      // rather than the app — on Home that name is the only confirmation of where this
      // is going.
      reason: 'Dispatch to ${target.title}',
    );
    // No haptic here: `Composer._send` already fired one on the tap, in the frame that
    // cleared the field. A second buzz when the host answers would read as a second
    // event, and there was only one.
    if (context.mounted) _say(context, outcome, target);
    return outcome.succeeded;
  }

  /// Interrupts the current turn; the agent stays alive and its context is untouched.
  /// Always says something, even on success: an interrupt's whole result is that nothing else
  /// happens, and silence is what the operator cannot tell from a missed tap.
  Future<bool> stop(BuildContext context, Cell target) async {
    final outcome = await agents.stop(target.ref, reason: 'Stop ${target.title}');
    if (outcome.succeeded) Tactile.sent();
    if (!context.mounted) return outcome.succeeded;
    _say(
      context,
      outcome,
      target,
      whenSent: '${target.title} was interrupted. It is still running.',
    );
    return outcome.succeeded;
  }

  /// Ends the cell: the pane leaves its workspace and the process stops.
  /// Heaviest haptic, as in `Tactile.answered`: irreversible and done from a pocket.
  Future<bool> close(BuildContext context, Cell target) async {
    final outcome = await agents.close(target.ref, reason: 'Close ${target.title}');
    if (outcome.succeeded) Tactile.answered();
    if (!context.mounted) return outcome.succeeded;
    _say(
      context,
      outcome,
      target,
      // Names what survives, not just what ended. The transcript staying on the machine
      // is the difference between "I lost that work" and "I cannot reach it from here",
      // and the operator cannot check from a pocket.
      whenSent: '${target.title} was closed. Its transcript stays on the machine.',
    );
    return outcome.succeeded;
  }

  /// The close Done schedules, run when its undo window has passed.
  ///
  /// Takes the messenger, not a context: the page that asked is gone by now. Says nothing on
  /// success — `Closed <agent>` was shown when Done was tapped — and a refusal in words.
  Future<bool> closeAfterUndo(ScaffoldMessengerState messenger, Cell target) async {
    final outcome = await agents.close(target.ref, reason: 'Close ${target.title}');
    if (outcome.succeeded) Tactile.answered();
    final notice = outcome.succeeded ? null : noticeFor(outcome, agent: target.title);
    if (notice != null) messenger.showSnackBar(SnackBar(content: Text(notice)));
    return outcome.succeeded;
  }

  /// Answers a pending prompt with the digit the host printed.
  /// Goes to `/input` (a key press), never `/dispatch`: on a structured cell (`tui: false`) a
  /// dispatch becomes a new user message and leaves the approval blocked. Silent on success;
  /// the card going away is the feedback.
  Future<bool> answer(BuildContext context, Cell target, PromptOption option) async {
    final outcome = await agents.sendInput(
      target.ref,
      option.key,
      reason: 'Answer ${target.title}',
    );
    if (outcome.succeeded) Tactile.answered();
    if (!context.mounted) return outcome.succeeded;
    _say(context, outcome, target);
    return outcome.succeeded;
  }

  /// Approves or rejects a LotusBot card (#392). Answers whether the card is settled: sent, or
  /// refused because it was answered elsewhere first, which the notice says.
  Future<bool> decide(BuildContext context, Approval card, {required bool approve}) async {
    final outcome = await agents.answerApproval(
      card.host,
      card.id,
      approve: approve,
      reason: '${approve ? 'Approve' : 'Reject'}: ${card.title}',
    );
    if (outcome.succeeded) Tactile.answered();
    if (context.mounted && !outcome.succeeded) {
      final notice = outcome is MutationRejected
          ? 'This card was already answered or closed: ${outcome.reason}'
          : noticeFor(outcome, agent: card.chat);
      if (notice != null) ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(notice)));
    }
    return outcome.succeeded || outcome is MutationRejected;
  }

  /// One notice path for all of them, so a success that deserves words and a failure that
  /// already has them cannot be reported in two different registers.
  void _say(
    BuildContext context,
    MutationOutcome outcome,
    Cell target, {
    String? whenSent,
  }) {
    final notice = outcome.succeeded ? whenSent : noticeFor(outcome, agent: target.title);
    if (notice == null) return;
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(notice)));
  }
}
