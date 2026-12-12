import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/core/ssh.dart';
import 'package:lotus_pocket/data/pairing_outcome.dart';
import 'package:lotus_pocket/data/ssh_pairing.dart';
import 'package:lotus_pocket/features/onboarding/ssh/ssh_connect_screen.dart';
import 'package:lotus_pocket/hosts/biometric_gate.dart';
import 'package:lotus_pocket/models/cell.dart';
import 'package:lotus_pocket/models/host_id.dart';
import 'package:lotus_pocket/models/pairing.dart';
import 'package:lotus_pocket/models/ssh_target.dart';

import '../../support/fake_security.dart';

const _hostKey = SshHostKey(type: 'ssh-ed25519', fingerprint: 'SHA256:7mQ2x0b4Yd1kPq3T9sVZcLr8uWnE5fHgJiA6oBy');
const _codeJson = '{"invite":"x","address":"100.64.0.10:8787","code":"75447516","expiresAt":1}';

class ScriptedRunner implements SshRunner {
  SshUnavailable? fail;
  String stdout = _codeJson;
  Completer<void>? hold;

  @override
  Future<SshRun> run({
    required SshTarget target,
    required String privateKeyPem,
    required FutureOr<bool> Function(SshHostKey key) checkHostKey,
    required String command,
    String? stdin,
    void Function()? onLoggedIn,
  }) async {
    if (!await checkHostKey(_hostKey)) throw const SshUnavailable(SshCause.hostKeyRejected, 'no');
    final failure = fail;
    if (failure != null) throw failure;
    onLoggedIn?.call();
    await hold?.future;
    return SshRun(exitCode: 0, stdout: stdout, stderr: '');
  }
}

class FixedKeys implements SshKeyMaker {
  @override
  SshKeyMaterial generate(String comment) =>
      SshKeyMaterial(privatePem: 'PEM', publicLine: 'ssh-ed25519 AAAA $comment');
}

PairedDevice _device() => PairedDevice(
      hostId: const HostId('vps'),
      hostLabel: 'devbox',
      baseUri: Uri.parse('http://100.64.0.10:8787'),
      deviceId: 'd',
      deviceToken: 't',
      expiresAt: DateTime(2030),
      hardExpiresAt: DateTime(2030),
      mode: 'standalone',
      caps: const HostCaps(protocol: 1, features: []),
    );

void main() {
  late ScriptedRunner runner;
  late List<String> pairedWith;
  late int opened;
  PairingOutcome pairAnswer = const PairingCodeRefused();

  Future<void> mount(WidgetTester tester) async {
    runner = ScriptedRunner();
    pairedWith = [];
    opened = 0;
    final ssh = SshPairing(
      store: InMemorySecureStore(),
      runner: runner,
      keyMaker: FixedKeys(),
      gate: BiometricGate(FakeBiometrics()),
      pair: ({required address, required code, required deviceName}) async {
        pairedWith.add('$address $code $deviceName');
        return pairAnswer;
      },
    );
    await tester.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      home: SshConnectScreen(ssh: ssh, onPaired: () => opened++, onBack: () {}),
    ));
    await tester.pumpAndSettle();
  }

  Future<void> typeAndConnect(WidgetTester tester, String server) async {
    await tester.enterText(find.byType(TextField).first, server);
    await tester.pump();
    await tester.tap(find.text('Connect'));
    await tester.pump();
  }

  // The route keeps running while a connect is open, so these wait a fixed time, not for stillness.
  Future<void> sheetUp(WidgetTester tester) async {
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 250));
    }
  }

  testWidgets('reads the server back as user, host and port', (tester) async {
    await mount(tester);

    await tester.enterText(find.byType(TextField).first, 'dev@100.64.0.10:2222');
    await tester.pump();

    expect(find.text('dev'), findsOneWidget);
    expect(find.text('100.64.0.10'), findsOneWidget);
    expect(find.text('2222'), findsOneWidget);
  });

  testWidgets('a mistyped server is refused on Connect without dialling', (tester) async {
    await mount(tester);

    await typeAndConnect(tester, 'just-a-host');

    expect(find.textContaining('user@host'), findsWidgets);
    expect(find.text('Connect a server'), findsOneWidget);
  });

  testWidgets('first visit asks to trust the server; trusting pairs and shows success', (tester) async {
    pairAnswer = PairingSucceeded(_device());
    await mount(tester);

    await typeAndConnect(tester, 'dev@100.64.0.10');
    await sheetUp(tester);
    expect(find.text('Is this your server?'), findsOneWidget);
    expect(find.text('7mQ2'), findsOneWidget);

    await tester.tap(find.text('Trust this server'));
    await tester.pumpAndSettle();

    expect(pairedWith, ['100.64.0.10:8787 75447516 Lotus Pocket']);
    expect(find.text('devbox is paired'), findsOneWidget);
    await tester.tap(find.text('Open'));
    expect(opened, 1);
  });

  testWidgets('cancelling the trust sheet goes back to the form, nothing paired', (tester) async {
    await mount(tester);

    await typeAndConnect(tester, 'dev@100.64.0.10');
    await sheetUp(tester);
    // The sheet's Cancel; the progress screen's own Cancel sits under the scrim.
    await tester.tap(find.text('Cancel').last);
    await tester.pumpAndSettle();

    expect(pairedWith, isEmpty);
    expect(find.text('Connect a server'), findsOneWidget);
  });

  testWidgets('shows the steps while the server works', (tester) async {
    pairAnswer = const PairingCodeRefused();
    await mount(tester);
    runner.hold = Completer<void>();

    await typeAndConnect(tester, 'dev@100.64.0.10');
    await sheetUp(tester);
    await tester.tap(find.text('Trust this server'));
    await sheetUp(tester);

    expect(find.text('Connecting'), findsOneWidget);
    expect(find.text('Logged in'), findsOneWidget);
    expect(find.text('Getting a pairing code'), findsOneWidget);

    runner.hold!.complete();
    await sheetUp(tester);
  });

  testWidgets('a refused key shows the authorized_keys line to copy', (tester) async {
    await mount(tester);
    runner.fail = const SshUnavailable(SshCause.authRefused, 'publickey');

    await typeAndConnect(tester, 'dev@100.64.0.10');
    await sheetUp(tester);
    await tester.tap(find.text('Trust this server'));
    await tester.pumpAndSettle();

    expect(find.text("Add this phone's key"), findsOneWidget);
    expect(find.textContaining('restrict,command="lotus-pair --json" ssh-ed25519 AAAA lotus-pocket'), findsOneWidget);
    expect(find.text('Try again'), findsOneWidget);
  });

  testWidgets('a stopped host says what to run', (tester) async {
    await mount(tester);
    runner.stdout = '{"error":"host_not_running","message":"no admin advert"}';

    await typeAndConnect(tester, 'dev@100.64.0.10');
    await sheetUp(tester);
    await tester.tap(find.text('Trust this server'));
    await tester.pumpAndSettle();

    expect(find.text('Lotus is not running there'), findsOneWidget);
    expect(find.text('sudo systemctl start lotus-host'), findsOneWidget);
  });
}
