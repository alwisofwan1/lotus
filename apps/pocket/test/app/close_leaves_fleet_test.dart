import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/composition_root.dart';
import 'package:lotus_pocket/core/transport.dart';
import 'package:lotus_pocket/models/app_build.dart';
import 'package:lotus_pocket/models/cell.dart';
import 'package:lotus_pocket/models/host_id.dart';
import 'package:lotus_pocket/models/pairing.dart';

import '../support/fake_recorder.dart';
import '../support/fake_security.dart';
import '../support/fake_transport.dart';

/// The wiring test: `FleetStore.markClosed` and `AgentRepository.onClosed` can each be right
/// and still never meet. This asserts the call, through the real composition root.
const HostId mac = HostId('mac');

class CloseTransport implements HttpTransport {
  @override
  Future<HttpReply> send({
    required String method,
    required Uri uri,
    Map<String, String> headers = const {},
    String? body,
  }) async {
    if (method == 'DELETE' && uri.path == '/m/cell/p-2') {
      return const HttpReply(status: 200, body: '{"ok":true}');
    }
    return const HttpReply(status: 503, body: '{}');
  }
}

Cell cell(String paneId) => Cell(
      host: mac,
      paneId: paneId,
      workspaceId: 'CNVS',
      agentType: 'claude',
      title: paneId,
      status: 'live',
      isAlive: true,
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('a confirmed close leaves the fleet without waiting for a snapshot', () async {
    final now = DateTime.utc(2026, 11, 30, 16);
    final store = InMemorySecureStore();
    final paired = PairedDevice(
      deviceToken: 'tok',
      deviceId: 'dev_a',
      expiresAt: now.add(const Duration(days: 2)),
      hardExpiresAt: now.add(const Duration(days: 20)),
      hostId: mac,
      hostLabel: 'Mac',
      mode: 'client',
      caps: const HostCaps(protocol: 1, features: ['fleet', 'close']),
      baseUri: Uri.parse('http://mac:9877'),
    );
    await store.write('host:mac', jsonEncode(paired.toJson()));
    final root = await CompositionRoot.boot(
      secureStore: store,
      biometrics: FakeBiometrics(),
      httpTransport: CloseTransport(),
      transport: FakeTransport(),
      recorder: FakeRecorder(),
      build: const AppBuild(version: '1.0.0', buildNumber: 1),
      now: () => now,
    );
    root.fleet.adopt(mac, [cell('p-1'), cell('p-2'), cell('p-3')]);

    final outcome = await root.agents.close(const CellRef(mac, 'p-2'), reason: 'Close p-2');
    expect(outcome.succeeded, isTrue);
    await Future<void>.delayed(const Duration(milliseconds: 350));

    expect(root.fleet.cells.map((c) => c.paneId), ['p-1', 'p-3']);
  });
}
