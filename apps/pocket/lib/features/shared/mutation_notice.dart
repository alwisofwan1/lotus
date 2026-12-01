import '../../data/mutation_outcome.dart';
import '../../hosts/host_failure.dart';

/// What to tell the operator after a mutation, in their words rather than the wire's.
/// Copy lives here because `data/` has no opinion on wording. Null means say nothing: a
/// landed dispatch is confirmed by the agent's reply. Every branch names a next move.
String? noticeFor(MutationOutcome outcome, {required String agent}) => switch (outcome) {
      MutationSent() => null,
      // Not an error, and worded so: the gate did its job and nothing was sent.
      MutationRefused() => 'Not sent — the check was cancelled.',
      MutationNeedsPairing(:final cause) => _pairingNotice(cause),
      MutationNoLiveSession() => '$agent has already exited. Go back to refresh the list.',
      // The host's own words, unsoftened: a 400 is our bug, and hiding it behind
      // friendlier copy would hide the bug too.
      MutationRejected(:final reason) => 'The host refused it: $reason',
      // Not a refusal and not a fault: the desktop can only start an agent while a board
      // is open in its window, and that is a thing the operator can go and do.
      MutationHostNotReady() =>
        'Lotus is running, but no project is open in its window. Open one there, then try again.',
      MutationUnreachable(:final failure) => _unreachableNotice(failure),
      MutationUnknownHost() => 'This agent belongs to a host that is no longer paired.',
    };

/// The same outcome in the fewest words, for the prompt box's title: `not sent, no connection`.
/// Null for a send that landed.
String? failWord(MutationOutcome outcome) => switch (outcome) {
      MutationSent() => null,
      MutationRefused() => 'check cancelled',
      MutationNeedsPairing() => 'pair again',
      MutationNoLiveSession() => 'agent exited',
      MutationRejected() => 'host refused',
      MutationHostNotReady() => 'no project open',
      MutationUnreachable(failure: HostAsleep()) => 'machine asleep',
      MutationUnreachable(failure: LotusNotRunning()) => 'Lotus not running',
      MutationUnreachable() => 'no connection',
      MutationUnknownHost() => 'host not paired',
    };

String _pairingNotice(HostFailure? cause) => switch (cause) {
      CredentialRevoked() => 'This device was revoked from the desktop. Pair again to continue.',
      // Distinct wording from revoked on purpose: the operator did nothing wrong, and a
      // message implying otherwise sends them looking for a mistake that is just a clock.
      CredentialExpired() => 'Access expired while you were away. Pair again to continue.',
      _ => 'Access has run out. Pair again from the desktop to continue.',
    };

/// The failure taxonomy already decided what to do about each of these; this only puts
/// it into a sentence. Each names the machine-side action, because none of them can be
/// fixed from the phone.
String _unreachableNotice(HostFailure failure) => switch (failure) {
      // No promise that it will pick this up later: there is no outbox, `_retry` only runs on a
      // tap, and Home clears the field before the outcome is known. Name the cause and the
      // machine-side action; the transcript line carries the retry.
      HostAsleep() => 'That machine is asleep — wake it, then send again.',
      LotusNotRunning() => 'The machine answered, but Lotus is not running on it.',
      TailnetDown() => 'No route to that machine — check Tailscale.',
      _ => 'Could not reach that machine.',
    };
