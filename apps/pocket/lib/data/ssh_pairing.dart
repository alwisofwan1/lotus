import 'dart:convert';

import '../core/secure_store.dart';
import '../core/ssh.dart';
import '../hosts/biometric_gate.dart';
import '../models/ssh_target.dart';
import 'pairing_outcome.dart';
import 'ssh_pairing_outcome.dart';

typedef PairWith = Future<PairingOutcome> Function({
  required String address,
  required String code,
  required String deviceName,
});

/// "Connect over SSH": log in, mint a code with `pair.sh --json`, then pair as a scan would.
class SshPairing {
  SshPairing({
    required this.store,
    required this.runner,
    required this.keyMaker,
    required this.pair,
    required this.gate,
  });

  final SecureStore store;
  final SshRunner runner;
  final SshKeyMaker keyMaker;

  final PairWith pair;

  /// Forgetting a host key lets a different server in, so it asks like any mutation (ADR-8).
  final BiometricGate gate;

  static const String _keyEntry = 'ssh:key';
  static const String _knownPrefix = 'ssh:known:';
  static const String _keyComment = 'lotus-pocket';

  /// Installed by `install.sh`; the `authorized_keys` line pins the key to it.
  static const String pairCommand = 'lotus-pair --json';

  SshKeyMaterial? _key;

  Future<String> publicKey() async => (await _loginKey()).publicLine;

  /// The line to add on the server: this key may run [pairCommand] and nothing else,
  /// so a lost phone cannot open a shell on a host with passwordless sudo.
  Future<String> authorizedKeysLine() async =>
      'restrict,command="$pairCommand" ${await publicKey()}';

  /// False when the operator did not confirm; the old key then stays trusted.
  Future<bool> forgetHostKey(SshTarget target) async {
    final verdict = await gate.authorize('Forget the key of ${target.knownHostKey}');
    if (!verdict.allowed) return false;
    await store.delete('$_knownPrefix${target.knownHostKey}');
    return true;
  }

  Future<SshPairingOutcome> connect({
    required SshTarget target,
    required String deviceName,
    required Future<bool> Function(SshHostKey key) trustNewHost,
    void Function(SshStep step)? onStep,
  }) async {
    onStep?.call(SshStep.loggingIn);
    final key = await _loginKey();
    final knownEntry = '$_knownPrefix${target.knownHostKey}';
    final known = _decodeHostKey((await store.readAll())[knownEntry]);
    SshHostKey? changedTo;

    final SshRun reply;
    try {
      reply = await runner.run(
        target: target,
        privateKeyPem: key.privatePem,
        command: pairCommand,
        onLoggedIn: () => onStep?.call(SshStep.gettingCode),
        checkHostKey: (presented) async {
          if (known != null) {
            if (presented == known) return true;
            changedTo = presented;
            return false;
          }
          if (!await trustNewHost(presented)) return false;
          await store.write(knownEntry, '${presented.type} ${presented.fingerprint}');
          return true;
        },
      );
    } on SshUnavailable catch (failure) {
      final presented = changedTo;
      if (known != null && presented != null) {
        return SshHostKeyChanged(expected: known, presented: presented);
      }
      return switch (failure.cause) {
        SshCause.hostKeyRejected => const SshHostKeyDeclined(),
        SshCause.authRefused => SshKeyNotAccepted(await authorizedKeysLine()),
        _ => SshUnreachable(failure.cause, failure.reason),
      };
    }

    final body = _decodeJson(reply.stdout);
    final address = body?['address'];
    final code = body?['code'];
    if (address is String && code is String) {
      onStep?.call(SshStep.pairing);
      return SshPairingFinished(await pair(address: address, code: code, deviceName: deviceName));
    }
    final slug = body?['error'];
    if (slug is String) return SshHostNotReady(slug, '${body?['message'] ?? ''}');
    final said = [reply.stderr.trim(), reply.stdout.trim()].where((s) => s.isNotEmpty).join('\n');
    return SshHostNotReady('unreadable_reply', 'exit ${reply.exitCode}${said.isEmpty ? '' : ': $said'}');
  }

  Future<SshKeyMaterial> _loginKey() async {
    final held = _key ?? _decodeKey((await store.readAll())[_keyEntry]);
    if (held != null) return _key = held;
    final made = keyMaker.generate(_keyComment);
    await store.write(_keyEntry, jsonEncode({'pem': made.privatePem, 'public': made.publicLine}));
    return _key = made;
  }

  static SshKeyMaterial? _decodeKey(String? raw) {
    final body = raw == null ? null : _decodeJson(raw);
    final pem = body?['pem'];
    final public = body?['public'];
    if (pem is! String || public is! String) return null;
    return SshKeyMaterial(privatePem: pem, publicLine: public);
  }

  static SshHostKey? _decodeHostKey(String? raw) {
    final parts = raw?.split(' ');
    if (parts == null || parts.length != 2) return null;
    return SshHostKey(type: parts[0], fingerprint: parts[1]);
  }

  static Map<String, Object?>? _decodeJson(String text) {
    try {
      final decoded = jsonDecode(text.trim());
      return decoded is Map<String, Object?> ? decoded : null;
    } on FormatException {
      return null;
    }
  }
}
