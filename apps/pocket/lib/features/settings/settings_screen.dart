import 'package:flutter/material.dart';

import '../../app/theme/theme.dart';
import '../../data/diagnostics.dart';
import '../../data/measurement_log.dart';
import '../../data/readdress_outcome.dart';
import '../../models/app_build.dart';
import '../../models/host_id.dart';
import '../shared/host_label.dart';
import '../shared/refreshable.dart';
import '../shared/name_machine.dart';
import 'widgets/app_build_block.dart';
import 'widgets/appearance_block.dart';
import 'widgets/feedback_block.dart';
import 'widgets/host_block.dart';
import 'widgets/pair_another.dart';
import 'widgets/unreadable_entries.dart';
import 'widgets/measurement_log_block.dart';
import 'widgets/readdress_dialog.dart';

/// Diagnostics: the paired machines and what the phone knows about each. Reached from the
/// switcher sheet; it is where an absent host capability is written down, not hidden.
class SettingsScreen extends StatelessWidget {
  const SettingsScreen({
    required this.read,
    required this.revision,
    required this.onUnpair,
    required this.onReaddress,
    required this.onRename,
    required this.onPairAnother,
    required this.onPairAgain,
    required this.onRefresh,
    required this.measurements,
    required this.running,
    this.appearance,
    this.feedback,
    super.key,
  });

  /// Reads a fresh snapshot. A function rather than a `Diagnostics` value because two
  /// of its fields are clock-dependent — a credential's runway is wrong the moment it
  /// is captured — so it is recomputed on every rebuild.
  final Diagnostics Function() read;

  /// What makes those rebuilds happen: the registry and the credential store, merged
  /// by `app/`. Taken as a bare [Listenable] rather than as the two objects, so this
  /// screen cannot reach a socket through the thing it listens to (ADR-13 no. 1).
  final Listenable revision;

  /// Returns once the host is gone. Handed down rather than called on a repository
  /// here, for the same reason: unpairing is policy, and `data/` owns the order it
  /// happens in.
  final Future<void> Function(HostId host) onUnpair;

  /// Moves a host to a new address, keeping its credential. Handed down like [onUnpair]:
  /// `data/` owns gate, parse and write order; this returns an outcome, copy stays here.
  final Future<ReaddressOutcome> Function(HostId host, String address) onReaddress;

  /// Re-dials every socket and re-reads every host. No notice is shown: [revision] already
  /// rebuilds the rows, and a snackbar would cover the evidence.
  final Future<void> Function() onRefresh;

  /// Renames a machine on this phone, or clears the name with null. Handed down like
  /// its neighbours: the store belongs to `data/`, and a widget does not get to write
  /// to it (ADR-13 no. 1).
  final Future<void> Function(HostId host, String? nickname) onRename;

  /// Opens the pairing flow for an additional machine; this screen already talks about the
  /// paired set (ADR-3 needs a second machine). A bare callback: routing belongs to `app/`.
  final VoidCallback onPairAnother;

  /// The same flow, at the address of a host whose credential has died.
  final void Function(String address) onPairAgain;

  /// Fase 0 counting (`plans/session-history-hardening/issues/01`) — read, not
  /// listened to: it is deliberately not a `ChangeNotifier` (see its own doc), so
  /// [MeasurementLogBlock] shows a snapshot rather than joining [revision].
  final MeasurementLog measurements;

  /// This phone's build, shown last (see [AppBuildBlock]).
  final AppBuild running;

  /// Read on every rebuild like [read]; null hides the picker.
  final AppearanceSettings Function()? appearance;

  /// The sound and haptics switches; null hides them.
  final FeedbackSettings Function()? feedback;

  @override
  Widget build(BuildContext context) {
    final t = context.tokens;

    return Scaffold(
      appBar: AppBar(
        backgroundColor: t.bg,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        title: Text(
          'Diagnostics',
          style: t.ui.copyWith(fontSize: 16, fontWeight: FontWeight.w500, color: t.text),
        ),
        iconTheme: IconThemeData(color: t.dim),
      ),
      body: SafeArea(
        top: false,
        child: ListenableBuilder(
          listenable: revision,
          builder: (context, _) => _body(context, read()),
        ),
      ),
    );
  }

  Widget _body(BuildContext context, Diagnostics diagnostics) {
    final t = context.tokens;

    return Refreshable(
      onRefresh: onRefresh,
      child: ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(20, 4, 20, 32),
      children: [
        for (final (i, host) in diagnostics.hosts.indexed)
          DecoratedBox(
            decoration: BoxDecoration(
              border: Border(top: i == 0 ? BorderSide.none : BorderSide(color: t.line)),
            ),
            child: HostBlock(
              host: host,
              onUnpair: () => _confirmUnpair(context, host),
              onReaddress: () => _changeAddress(context, host),
              onRename: () => _rename(context, host),
              onPairAgain: () => onPairAgain(host.origin),
            ),
          ),
        PairAnother(onTap: onPairAnother),
        if (diagnostics.unreadableEntries.isNotEmpty)
          UnreadableEntries(keys: diagnostics.unreadableEntries),
        MeasurementLogBlock(measurements: measurements),
        if (appearance case final look?) AppearanceBlock(settings: look()),
        if (feedback case final feel?) FeedbackBlock(settings: feel()),
        AppBuildBlock(running: running),
      ],
      ),
    );
  }

  /// Asks what this phone should call the machine. No gate or confirmation: it changes a word
  /// on this phone and is undone by doing it again. Same sheet as the pairing screen.
  Future<void> _rename(BuildContext context, HostDiagnosis host) async {
    final chosen = await showNameMachine(
      context,
      hostLabel: host.label,
      // The name it already has, else the guess. Opening this on an empty field would
      // make a rename feel like starting over.
      suggestion: host.nickname ?? suggestedNickname(host.label),
    );
    if (chosen == null || !context.mounted) return;

    await onRename(host.host, switch (chosen) {
      MachineNamed(:final name) => name,
      // Clearing the field is how an operator goes back to the hostname.
      MachineUnnamed() => null,
    });
  }

  /// Asks where the host is now, and reports the result. No confirmation: the dialog is the
  /// deliberation and a typo is reversible. The biometric gate (ADR-8) comes after the address
  /// parses, so a typo never costs a fingerprint.
  Future<void> _changeAddress(BuildContext context, HostDiagnosis host) async {
    final typed = await showDialog<String>(
      context: context,
      builder: (_) => ReaddressDialog(label: host.label, origin: host.origin),
    );
    // Null is Cancel. An empty string is a field the operator emptied, which
    // `readAddress` refuses with its own words — so it is still worth sending.
    if (typed == null || !context.mounted) return;

    final notice = _noticeFor(await onReaddress(host.host, typed));
    if (notice == null || !context.mounted) return;
    ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(notice)));
  }

  /// **Success says nothing.** The origin line and the `reach` row under it are already
  /// rebuilding from the registry, and a snackbar announcing victory would sit on top
  /// of the evidence the operator came here to read.
  static String? _noticeFor(ReaddressOutcome outcome) => switch (outcome) {
        ReaddressDone() => null,
        ReaddressRefused() => 'Not changed — the address stays as it was.',
        // The parser's own words. It is the only thing that knows which part of what
        // was typed it could not read.
        ReaddressUnreadable(:final reason) => reason,
      };

  /// Confirms, because the way back is an 8-digit code from a machine the operator may be
  /// away from. Says what unpairing does not undo: the agents keep running on the host.
  Future<void> _confirmUnpair(BuildContext context, HostDiagnosis host) async {
    final confirmed = await showDialog<bool>(
      context: context,
      // The route's tokens, not the opener's, so the dialog follows a theme change.
      builder: (context) => _unpairDialog(context, context.tokens, host),
    );

    if (confirmed != true) return;
    await onUnpair(host.host);
  }

  static Widget _unpairDialog(BuildContext context, AppTokens t, HostDiagnosis host) =>
      AlertDialog(
        backgroundColor: Color.alphaBlend(t.raise, t.bg),
        title: Text('Unpair ${host.label}?',
            style: t.ui.copyWith(fontSize: 16, fontWeight: FontWeight.w500, color: t.text)),
        content: Text(
          'This phone loses its key and stops showing this machine. Agents there keep '
          'running. Pairing again needs a new code from Lotus.',
          style: t.ui.copyWith(fontSize: 13, height: 1.5, color: t.muted),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: Text('Cancel', style: t.ui.copyWith(fontSize: 13.5, color: t.dim)),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: Text('Unpair',
                style: t.ui.copyWith(
                    fontSize: 13.5, fontWeight: FontWeight.w600, color: t.error)),
          ),
        ],
      );
}
