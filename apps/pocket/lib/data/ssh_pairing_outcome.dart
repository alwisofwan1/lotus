import '../models/ssh_target.dart';
import 'pairing_outcome.dart';

/// Where a connect is, for the three steps on screen.
enum SshStep { addingKey, loggingIn, gettingCode, pairing }

sealed class SshPairingOutcome {
  const SshPairingOutcome();
}

/// SSH did its part; [pairing] says whether the host then accepted the phone.
class SshPairingFinished extends SshPairingOutcome {
  const SshPairingFinished(this.pairing);

  final PairingOutcome pairing;
}

class SshUnreachable extends SshPairingOutcome {
  const SshUnreachable(this.cause, this.reason);

  final SshCause cause;
  final String reason;
}

/// The server does not know this phone's key yet: [authorizedKeysLine] is what to add.
class SshKeyNotAccepted extends SshPairingOutcome {
  const SshKeyNotAccepted(this.authorizedKeysLine);

  final String authorizedKeysLine;
}

/// The password did not open the server, or the server takes keys only. Nothing was added.
class SshPasswordRefused extends SshPairingOutcome {
  const SshPasswordRefused(this.authorizedKeysLine);

  final String authorizedKeysLine;
}

class SshHostKeyDeclined extends SshPairingOutcome {
  const SshHostKeyDeclined();
}

/// The server presented a different key than the one trusted before. Never auto-accepted.
class SshHostKeyChanged extends SshPairingOutcome {
  const SshHostKeyChanged({required this.expected, required this.presented});

  final SshHostKey expected;
  final SshHostKey presented;
}

/// Logged in, but the machine could not mint a code. [slug] is `pair.sh`'s stable error name.
class SshHostNotReady extends SshPairingOutcome {
  const SshHostNotReady(this.slug, this.message);

  final String slug;
  final String message;
}
