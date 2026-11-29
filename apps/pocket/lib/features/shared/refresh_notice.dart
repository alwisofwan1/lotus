import 'package:flutter/material.dart';

import '../../data/fleet_repository.dart';
import '../../models/host_id.dart';

/// What to say after a pull-to-refresh, or null to say nothing. Success is silent: the screen
/// behind the snackbar is the result. It speaks only when a host did not answer, in a few
/// words naming which machine and why. Copy lives here, not in `data/`.
String? refreshNotice(
  HydrationReport report, {
  required String Function(HostId host) label,
}) {
  if (report.complete) return null;

  final failed = report.failed;
  if (failed.length == 1) {
    final entry = failed.entries.first;
    return '${label(entry.key)} ${_cause(entry.value.code)}';
  }

  // Past one, names stop helping: a snackbar cannot carry three of them and stay
  // readable, and the count plus Diagnostics is the honest short answer.
  return '${failed.length} machines did not answer. Diagnostics has the detail.';
}

/// The predicate half of the sentence, so the host's name can be the subject.
///
/// Reads as `mac is asleep.` — the machine first, then what is true of it, which is the
/// same order the Agent page's `TerminalOnlyNotice` uses and for the same reason.
String _cause(String? code) => switch (code) {
      'host_asleep' => 'is asleep.',
      'lotus_not_running' => 'answered, but Lotus is not running on it.',
      'tailnet_down' => 'is not reachable — check Tailscale.',
      'credential_expired' => 'needs unlocking — access expired while you were away.',
      'credential_revoked' => 'revoked this phone. Pair it again.',
      _ => 'did not answer.',
    };

/// Shows [refreshNotice], or nothing, so "success is silent" is one decision, not one per screen.
void showRefreshOutcome(
  BuildContext context,
  HydrationReport report, {
  required String Function(HostId host) label,
}) {
  final notice = refreshNotice(report, label: label);
  if (notice == null) return;
  ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(notice)));
}
