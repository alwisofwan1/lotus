import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/projects_route.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/data/fleet_store.dart';
import 'package:lotus_pocket/features/home/widgets/project_row.dart';
import 'package:lotus_pocket/hosts/biometric_gate.dart';
import 'package:lotus_pocket/hosts/credentials.dart';
import 'package:lotus_pocket/hosts/host_registry.dart';
import 'package:lotus_pocket/hosts/paired_host.dart';
import 'package:lotus_pocket/models/pairing.dart';
import 'package:lotus_pocket/models/cell.dart';
import 'package:lotus_pocket/models/host_id.dart';

import '../support/fake_security.dart';
import '../support/fake_transport.dart';

const HostId vps = HostId('vps');
const HostId studio = HostId('studio');

PairedHost pairedVps(List<String> features) => PairedHost(
  id: vps,
  label: 'vps',
  baseUri: Uri.parse('ws://vps:8787'),
  mode: 'standalone',
  caps: HostCaps(protocol: 1, features: features),
);

Map<String, Object?> helloWith(List<String> features) => {
  'type': 'hello',
  'hostId': vps.value,
  'hostLabel': 'vps',
  'mode': 'standalone',
  'hostCaps': {'protocol': 1, 'features': features},
};

/// The seam that the widget tests of `issues/03` could not reach, and that a real phone
/// found broken on 2026-09-11: the index has to redraw when a **machine** changes its mind,
/// not only when the fleet does.
///
/// `hostCaps` arrive on `hello`, seconds after this route is first built. Everything else
/// reactive on this screen hangs off `FleetStore`; capabilities do not, and nothing was
/// listening. The door never appeared against a host that was advertising it.
void main() {
  late FakeTransport sockets;
  late FakeHttpTransport http;
  late Credentials credentials;
  late HostRegistry registry;
  late FleetStore fleet;

  setUp(() {
    sockets = FakeTransport();
    http = FakeHttpTransport();
    credentials = Credentials(
      store: InMemorySecureStore(),
      now: DateTime.now,
      gate: BiometricGate(FakeBiometrics()),
    );
    registry = HostRegistry(
      transport: sockets,
      httpTransport: http,
      tokenReader: credentials.tokenFor,
      sleep: (_) async {},
    );
    fleet = FleetStore(registry.events);
    // A machine has answered, so Home draws its index and not the loading skeleton.
    fleet.adopt(const HostId('answered'), const []);
  });

  tearDown(() {
    fleet.dispose();
    registry.dispose();
  });

  Widget route({void Function(String? address)? onPairHost}) => MaterialApp(
    theme: buildAppTheme(),
    home: ProjectsRoute(
      registry: registry,
      fleet: fleet,
      hostLabel: (_) => '',
      onOpenProject: (_) {},
      onOpenAgent: (_) {},
      onOpenDiagnostics: () {},
      credentials: onPairHost == null ? null : credentials,
      onPairHost: onPairHost,
      onRefresh: () async {},
      onAddProject: (_) {},
    ),
  );

  Cell running(HostId host, String project, {String? turn}) => Cell(
    host: host,
    paneId: project,
    workspaceId: project,
    workspaceLabel: project,
    title: 'Agent on $project',
    agentType: 'claude',
    status: 'live',
    isAlive: true,
    turn: turn,
  );

  PairedHost pairedStudio() => PairedHost(
    id: studio,
    label: 'Studio Mac',
    baseUri: Uri.parse('http://studio:8787'),
    mode: 'client',
    caps: const HostCaps(protocol: 1, features: ['fleet']),
  );

  Future<void> remember(PairedHost host, {bool expired = false}) async {
    await credentials.remember(
      PairedDevice(
        deviceToken: 'test-token',
        deviceId: 'test-device',
        expiresAt: DateTime.now().add(Duration(hours: expired ? -1 : 24)),
        hardExpiresAt: DateTime.now().add(const Duration(days: 3)),
        hostId: host.id,
        hostLabel: host.label,
        mode: host.mode,
        caps: host.caps,
        baseUri: host.baseUri,
      ),
    );
    registry.add(host);
  }

  testWidgets('filters project rows and preserves approvals from other hosts', (
    tester,
  ) async {
    await remember(pairedStudio());
    await remember(pairedVps(const ['fleet']));
    fleet.adopt(studio, [running(studio, 'Studio project')]);
    fleet.adopt(vps, [running(vps, 'VPS project', turn: 'needs-input')]);

    await tester.pumpWidget(route(onPairHost: (_) {}));
    await tester.tap(find.text('All machines'));
    await tester.pumpAndSettle();
    expect(find.text('Studio Mac'), findsOneWidget);
    expect(find.text('1 need you'), findsWidgets);
    await tester.tap(find.text('Studio Mac'));
    await tester.pumpAndSettle();
    expect(find.text('Studio project'), findsOneWidget);
    expect(find.widgetWithText(ProjectRow, 'VPS project'), findsNothing);
    expect(find.text('Agent on VPS project'), findsOneWidget);

    await tester.tap(find.text('Studio Mac'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('All machines'));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(ProjectRow, 'VPS project'), findsOneWidget);

    await tester.tap(find.text('All machines'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('vps'));
    await tester.pumpAndSettle();
    registry.remove(vps);
    fleet.forget(vps);
    await tester.pumpAndSettle();
    expect(find.text('Studio Mac'), findsOneWidget);
    expect(find.text('Studio project'), findsOneWidget);
  });

  testWidgets(
    'single host opens pairing and expired rows route to the original address',
    (tester) async {
      final host = pairedStudio();
      await remember(host, expired: true);
      String? pairedAddress;
      var paired = false;
      await tester.pumpWidget(
        route(
          onPairHost: (address) {
            paired = true;
            pairedAddress = address;
          },
        ),
      );

      await tester.tap(find.text('Studio Mac'));
      await tester.pumpAndSettle();
      expect(find.text('All machines'), findsNothing);
      expect(find.text('Key expired'), findsOneWidget);
      await tester.tap(find.text('Pair again'));
      await tester.pumpAndSettle();
      expect(pairedAddress, host.baseUri.toString());

      paired = false;
      await tester.tap(find.text('Studio Mac'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Pair another machine'));
      await tester.pumpAndSettle();
      expect(paired, isTrue);
      expect(pairedAddress, isNull);
    },
  );

  testWidgets(
    'the door appears when the machine says so, not only when the route is built',
    (tester) async {
      registry.add(pairedVps(const ['fleet', 'stream']));
      registry.connect(vps);
      await tester.pumpWidget(route());
      await tester.pumpAndSettle();

      expect(
        find.text('Add project'),
        findsNothing,
        reason: 'this host has not offered anything yet',
      );

      // What a host sends the instant its socket attaches — the only signal the phone gets
      // that says "your picture of this machine may be out of date".
      sockets.channels.single.emit(
        helloWith(const ['fleet', 'stream', 'projects-create']),
      );
      await tester.pumpAndSettle();

      expect(find.text('Add project'), findsOneWidget);
    },
  );

  testWidgets('and it goes away again when a machine stops offering it', (
    tester,
  ) async {
    registry.add(pairedVps(const ['fleet', 'projects-create']));
    registry.connect(vps);
    await tester.pumpWidget(route());
    await tester.pumpAndSettle();

    expect(find.text('Add project'), findsOneWidget);

    // A host rolled back to an older binary. The door must not linger.
    sockets.channels.single.emit(helloWith(const ['fleet']));
    await tester.pumpAndSettle();

    expect(find.text('Add project'), findsNothing);
  });
}
