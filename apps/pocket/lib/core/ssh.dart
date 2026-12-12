import 'dart:async';

import '../models/ssh_target.dart';

/// The SSH seam: one command, one answer. `data/` never names the SSH library.
abstract interface class SshRunner {
  /// Throws [SshUnavailable] when no command ran; a non-zero exit is an answer, not a throw.
  /// With [password], logs in with it instead of the key (only to add the key; never stored).
  Future<SshRun> run({
    required SshTarget target,
    required String privateKeyPem,
    required FutureOr<bool> Function(SshHostKey key) checkHostKey,
    required String command,
    String? stdin,
    void Function()? onLoggedIn,
    String? password,
  });
}

class SshRun {
  const SshRun({required this.exitCode, required this.stdout, required this.stderr});

  final int exitCode;
  final String stdout;
  final String stderr;
}

class SshUnavailable implements Exception {
  const SshUnavailable(this.cause, this.reason);

  final SshCause cause;
  final String reason;

  @override
  String toString() => 'SshUnavailable(${cause.name}): $reason';
}

/// The phone's own login key, in the two forms SSH needs.
class SshKeyMaterial {
  const SshKeyMaterial({required this.privatePem, required this.publicLine});

  /// OpenSSH private key; never leaves the Keystore except into [SshRunner.run].
  final String privatePem;

  /// `ssh-ed25519 AAAA… comment`, one `authorized_keys` line.
  final String publicLine;
}

abstract interface class SshKeyMaker {
  SshKeyMaterial generate(String comment);
}
