import 'dart:async';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/core/ssh.dart';
import 'package:lotus_pocket/data/pairing_outcome.dart';
import 'package:lotus_pocket/data/ssh_pairing.dart';
import 'package:lotus_pocket/data/ssh_pairing_outcome.dart';
import 'package:lotus_pocket/hosts/biometric_gate.dart';
import 'package:lotus_pocket/models/ssh_target.dart';

import '../support/fake_security.dart';

const _vps = SshTarget(user: 'dev', host: '100.64.0.10');
const _hostKey = SshHostKey(type: 'ssh-ed25519', fingerprint: 'SHA256:abc');
const _otherKey = SshHostKey(type: 'ssh-ed25519', fingerprint: 'SHA256:xyz');

class FakeRunner implements SshRunner {
  SshHostKey presents = _hostKey;
  SshRun answer = const SshRun(
    exitCode: 0,
    stdout: '{"invite":"lotus-pair://invite?v=1&address=100.64.0.10%3A8787&code=75447516",'
        '"address":"100.64.0.10:8787","code":"75447516","expiresAt":1}\n',
    stderr: '',
  );
  SshUnavailable? fail;
  final List<({String command, String? stdin, String pem})> calls = [];
  final List<String?> passwords = [];

  /// When set, a password login fails as a wrong password would.
  String? acceptPassword;

  @override
  Future<SshRun> run({
    required SshTarget target,
    required String privateKeyPem,
    required FutureOr<bool> Function(SshHostKey key) checkHostKey,
    required String command,
    String? stdin,
    void Function()? onLoggedIn,
    String? password,
  }) async {
    calls.add((command: command, stdin: stdin, pem: privateKeyPem));
    passwords.add(password);
    if (!await checkHostKey(presents)) {
      throw const SshUnavailable(SshCause.hostKeyRejected, 'rejected');
    }
    if (password != null) {
      if (password != acceptPassword) throw const SshUnavailable(SshCause.authRefused, 'password');
      return const SshRun(exitCode: 0, stdout: '', stderr: '');
    }
    final failure = fail;
    if (failure != null) throw failure;
    onLoggedIn?.call();
    return answer;
  }
}

class CountingKeyMaker implements SshKeyMaker {
  int made = 0;

  @override
  SshKeyMaterial generate(String comment) {
    made += 1;
    return SshKeyMaterial(privatePem: 'PEM-$made', publicLine: 'ssh-ed25519 AAAA$made $comment');
  }
}

void main() {
  late InMemorySecureStore store;
  late FakeRunner runner;
  late CountingKeyMaker keys;
  late List<({String address, String code, String deviceName})> paired;
  late SshPairing ssh;
  late List<SshHostKey> asked;
  late FakeBiometrics biometrics;
  var trust = true;

  setUp(() {
    store = InMemorySecureStore();
    runner = FakeRunner();
    keys = CountingKeyMaker();
    paired = [];
    asked = [];
    trust = true;
    biometrics = FakeBiometrics();
    ssh = SshPairing(
      gate: BiometricGate(biometrics),
      store: store,
      runner: runner,
      keyMaker: keys,
      pair: ({required address, required code, required deviceName}) async {
        paired.add((address: address, code: code, deviceName: deviceName));
        return const PairingCodeRefused();
      },
    );
  });

  Future<SshPairingOutcome> connect({void Function(SshStep)? onStep}) => ssh.connect(
        target: _vps,
        deviceName: 'Tablet',
        onStep: onStep,
        trustNewHost: (key) async {
          asked.add(key);
          return trust;
        },
      );

  group('the login key', () {
    test('is made once and kept in the secure store', () async {
      final first = await ssh.publicKey();
      final again = await ssh.publicKey();

      expect(first, again);
      expect(first, startsWith('ssh-ed25519 '));
      expect(keys.made, 1);
      expect(store.entries.keys.where((k) => k.startsWith('ssh:')), isNotEmpty);
    });

    test('survives a restart', () async {
      final first = await ssh.publicKey();
      final reborn = SshPairing(
        gate: BiometricGate(biometrics),
        store: store,
        runner: runner,
        keyMaker: keys,
        pair: ({required address, required code, required deviceName}) async => const PairingCodeRefused(),
      );

      expect(await reborn.publicKey(), first);
      expect(keys.made, 1);
    });
  });

  group('connect', () {
    test('runs only the installed pairing command and pairs with what it printed', () async {
      final outcome = await connect();

      expect(runner.calls.single.command, 'lotus-pair --json');
      expect(runner.calls.single.stdin, isNull);
      expect(runner.calls.single.pem, 'PEM-1');
      expect(paired.single, (address: '100.64.0.10:8787', code: '75447516', deviceName: 'Tablet'));
      expect(outcome, isA<SshPairingFinished>());
      expect((outcome as SshPairingFinished).pairing, isA<PairingCodeRefused>());
    });

    test('asks to trust a new server once, then remembers it', () async {
      await connect();
      await connect();

      expect(asked, [_hostKey]);
    });

    test('a declined server is not remembered and nothing pairs', () async {
      trust = false;

      final outcome = await connect();

      expect(outcome, isA<SshHostKeyDeclined>());
      expect(paired, isEmpty);
      expect(store.entries.keys.where((k) => k.startsWith('ssh:known:')), isEmpty);
    });

    test('a changed host key stops without asking, naming both keys', () async {
      await connect();
      runner.presents = _otherKey;
      asked.clear();

      final outcome = await connect();

      expect(asked, isEmpty);
      expect(outcome, isA<SshHostKeyChanged>());
      final changed = outcome as SshHostKeyChanged;
      expect((changed.expected, changed.presented), (_hostKey, _otherKey));
      expect(paired, hasLength(1));
    });

    test('forgetting a host key lets the next connect ask again', () async {
      await connect();
      runner.presents = _otherKey;
      expect(await ssh.forgetHostKey(_vps), isTrue);

      await connect();

      expect(asked, [_hostKey, _otherKey]);
    });

    test('forgetting a host key needs the operator; a refusal keeps it', () async {
      await connect();
      biometrics.answer = false;

      expect(await ssh.forgetHostKey(_vps), isFalse);
      expect(store.entries.keys.where((k) => k.startsWith('ssh:known:')), hasLength(1));
    });

    test('reports its steps in order', () async {
      final steps = <SshStep>[];

      await connect(onStep: steps.add);

      expect(steps, [SshStep.loggingIn, SshStep.gettingCode, SshStep.pairing]);
    });

    test('a refused login never reaches the code step', () async {
      runner.fail = const SshUnavailable(SshCause.authRefused, 'publickey');
      final steps = <SshStep>[];

      await connect(onStep: steps.add);

      expect(steps, [SshStep.loggingIn]);
    });

    test('a refused login hands back an authorized_keys line pinned to the pairing command', () async {
      runner.fail = const SshUnavailable(SshCause.authRefused, 'publickey');

      final outcome = await connect();

      expect(outcome, isA<SshKeyNotAccepted>());
      final line = (outcome as SshKeyNotAccepted).authorizedKeysLine;
      expect(line, 'restrict,command="lotus-pair --json" ${await ssh.publicKey()}');
    });

    test('an unreachable server says why', () async {
      runner.fail = const SshUnavailable(SshCause.timedOut, 'timed out');

      final outcome = await connect();

      expect(outcome, isA<SshUnreachable>());
      expect((outcome as SshUnreachable).cause, SshCause.timedOut);
    });

    test('a host-side refusal keeps the script slug and message', () async {
      runner.answer = const SshRun(
        exitCode: 1,
        stdout: '{"error":"host_not_running","message":"no admin advert at /x"}\n',
        stderr: '',
      );

      final outcome = await connect();

      expect(outcome, isA<SshHostNotReady>());
      final notReady = outcome as SshHostNotReady;
      expect((notReady.slug, notReady.message), ('host_not_running', 'no admin advert at /x'));
      expect(paired, isEmpty);
    });

    test('output that is not the script JSON is reported with stderr', () async {
      runner.answer = const SshRun(exitCode: 127, stdout: '', stderr: 'bash: command not found\n');

      final outcome = await connect();

      expect(outcome, isA<SshHostNotReady>());
      final notReady = outcome as SshHostNotReady;
      expect(notReady.slug, 'unreadable_reply');
      expect(notReady.message, contains('command not found'));
    });
  });

  group('password once', () {
    Future<SshPairingOutcome> withPassword(String password, {void Function(SshStep)? onStep}) =>
        ssh.addKeyAndConnect(
          target: _vps,
          password: password,
          deviceName: 'Tablet',
          onStep: onStep,
          trustNewHost: (key) async {
            asked.add(key);
            return trust;
          },
        );

    test('installs the pinned line with the password, then pairs with the key', () async {
      runner.acceptPassword = 'hunter2';
      final steps = <SshStep>[];

      final outcome = await withPassword('hunter2', onStep: steps.add);

      expect(runner.passwords, ['hunter2', null]);
      expect(runner.calls.first.command, contains('restrict,command="lotus-pair --json" ssh-ed25519 AAAA1 lotus-pocket'));
      expect(runner.calls.last.command, 'lotus-pair --json');
      expect(paired, hasLength(1));
      expect(outcome, isA<SshPairingFinished>());
      expect(steps, [SshStep.addingKey, SshStep.loggingIn, SshStep.gettingCode, SshStep.pairing]);
      expect(asked, [_hostKey], reason: 'the server is trusted once, not again for the key login');
    });

    test('a wrong password adds nothing and keeps nothing', () async {
      runner.acceptPassword = 'right';

      final outcome = await withPassword('wrong');

      expect(outcome, isA<SshPasswordRefused>());
      expect((outcome as SshPasswordRefused).authorizedKeysLine, contains('lotus-pair'));
      expect(runner.calls, hasLength(1));
      expect(store.entries.values.where((v) => v.contains('wrong')), isEmpty);
    });
  });

  group('installKeyCommand, run in a real shell', () {
    const line = 'restrict,command="lotus-pair --json" ssh-ed25519 AAAAx lotus-pocket';
    late Directory home;

    setUp(() => home = Directory.systemTemp.createTempSync('ssh-home-'));
    tearDown(() => home.deleteSync(recursive: true));

    Future<String> runIt() async {
      final r = await Process.run('sh', ['-c', SshPairing.installKeyCommand(line)], environment: {'HOME': home.path});
      expect(r.exitCode, 0, reason: '${r.stderr}');
      return File('${home.path}/.ssh/authorized_keys').readAsStringSync();
    }

    test('creates the file with the line', () async {
      expect(await runIt(), '$line\n');
    });

    test('twice still means once', () async {
      await runIt();
      expect(await runIt(), '$line\n');
    });

    test('never glues onto a last line with no newline', () async {
      Directory('${home.path}/.ssh').createSync();
      File('${home.path}/.ssh/authorized_keys').writeAsStringSync('ssh-ed25519 OTHER laptop');

      expect(await runIt(), 'ssh-ed25519 OTHER laptop\n$line\n');
    });

    test('a single quote in a key line is refused, not quoted wrongly', () {
      expect(() => SshPairing.installKeyCommand("x' ; rm -rf ~ ; '"), throwsArgumentError);
    });
  });
}
