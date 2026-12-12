import 'dart:convert';

import '../core/secure_store.dart';
import '../core/ssh.dart';
import '../hosts/biometric_gate.dart';
import '../models/ssh_target.dart';
import 'pairing_outcome.dart';
import 'ssh_pairing_outcome.dart';

typedef PairWith =
    Future<PairingOutcome> Function({required String address, required String code, required String deviceName});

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
  /// so it opens no shell itself. It still mints pairing codes, and a code admits a device to the
  /// host's terminals: a lost phone needs this line deleted on the server, not only a revoke in Lotus.
  Future<String> authorizedKeysLine() async => 'restrict,command="$pairCommand" ${await publicKey()}';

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
    final check = await _HostCheck.load(store, '$_knownPrefix${target.knownHostKey}', trustNewHost);

    final SshRun reply;
    try {
      reply = await runner.run(
        target: target,
        privateKeyPem: key.privatePem,
        command: pairCommand,
        onLoggedIn: () => onStep?.call(SshStep.gettingCode),
        checkHostKey: check.verify,
      );
    } on SshUnavailable catch (failure) {
      return check.changed ??
          switch (failure.cause) {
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

  /// Logs in once with [password], appends the pinned key line, then pairs with the key as usual.
  Future<SshPairingOutcome> addKeyAndConnect({
    required SshTarget target,
    required String password,
    required String deviceName,
    required Future<bool> Function(SshHostKey key) trustNewHost,
    void Function(SshStep step)? onStep,
  }) async {
    onStep?.call(SshStep.addingKey);
    final key = await _loginKey();
    final line = await authorizedKeysLine();
    final check = await _HostCheck.load(store, '$_knownPrefix${target.knownHostKey}', trustNewHost);

    final SshRun reply;
    try {
      reply = await runner.run(
        target: target,
        privateKeyPem: key.privatePem,
        password: password,
        command: installKeyCommand(line),
        checkHostKey: check.verify,
      );
    } on SshUnavailable catch (failure) {
      return check.changed ??
          switch (failure.cause) {
            SshCause.hostKeyRejected => const SshHostKeyDeclined(),
            SshCause.authRefused => SshPasswordRefused(line),
            _ => SshUnreachable(failure.cause, failure.reason),
          };
    }
    if (reply.exitCode != 0) {
      final said = [reply.stderr.trim(), reply.stdout.trim()].where((s) => s.isNotEmpty).join('\n');
      return SshHostNotReady('key_not_added', 'exit ${reply.exitCode}${said.isEmpty ? '' : ': $said'}');
    }
    return connect(target: target, deviceName: deviceName, trustNewHost: trustNewHost, onStep: onStep);
  }

  /// Appends [line] to `~/.ssh/authorized_keys` unless it is already there, keeping the file private.
  static String installKeyCommand(String line) {
    if (line.contains("'")) throw ArgumentError('a key line never holds a single quote: $line');
    const file = r'"$HOME/.ssh/authorized_keys"';
    return 'umask 077 && mkdir -p "\$HOME/.ssh" && touch $file && '
        "{ grep -qxF '$line' $file || "
        "{ [ -z \"\$(tail -c1 $file)\" ] || echo >> $file; printf '%s\\n' '$line' >> $file; }; }";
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

/// Trust on first use for one host:port, shared by the key login and the password login.
class _HostCheck {
  _HostCheck._(this._store, this._entry, this._known, this._trustNew);

  static Future<_HostCheck> load(
    SecureStore store,
    String entry,
    Future<bool> Function(SshHostKey key) trustNew,
  ) async => _HostCheck._(store, entry, SshPairing._decodeHostKey((await store.readAll())[entry]), trustNew);

  final SecureStore _store;
  final String _entry;
  final SshHostKey? _known;
  final Future<bool> Function(SshHostKey key) _trustNew;
  SshHostKey? _presentedInstead;

  /// Set when the server showed a different key than the trusted one.
  SshHostKeyChanged? get changed {
    final known = _known;
    final presented = _presentedInstead;
    return known == null || presented == null ? null : SshHostKeyChanged(expected: known, presented: presented);
  }

  Future<bool> verify(SshHostKey presented) async {
    final known = _known;
    if (known != null) {
      if (presented == known) return true;
      _presentedInstead = presented;
      return false;
    }
    if (!await _trustNew(presented)) return false;
    await _store.write(_entry, '${presented.type} ${presented.fingerprint}');
    return true;
  }
}
