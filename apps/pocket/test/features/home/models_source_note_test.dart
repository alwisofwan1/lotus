import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/home/models_source_note.dart';
import 'package:lotus_pocket/features/home/widgets/spawn_controls.dart';
import 'package:lotus_pocket/models/bootstrap.dart';

void main() {
  final now = DateTime.fromMillisecondsSinceEpoch(1795000000 * 1000);
  SpawnRunner codex(int? asOf) => SpawnRunner.of(HostRunner.fromJson({
        'id': 'codex',
        'modelsSource': 'codex-cache',
        'modelsAsOf': ?asOf,
      }));

  test('names the codex cache and its age', () {
    expect(modelsSourceNote(codex(1795000000 - 3 * 86400), now: now), 'From Codex on this machine · updated 3 days ago');
    expect(modelsSourceNote(codex(1795000000 - 7200), now: now), 'From Codex on this machine · updated 2 h ago');
    expect(modelsSourceNote(codex(null), now: now), 'From Codex on this machine');
  });

  test("names Claude's own list and when it was read", () {
    final r = SpawnRunner.of(HostRunner.fromJson({'id': 'claude', 'modelsSource': 'claude', 'modelsAsOf': 1795000000 - 600}));
    expect(modelsSourceNote(r, now: now), 'From Claude on this machine · read 10 min ago');
  });

  test('says nothing when the host did not say', () {
    expect(modelsSourceNote(SpawnRunner.of(HostRunner.fromJson({'id': 'cursor'}))), isNull);
  });

  test('parses installed and signed-in, absent meaning fine', () {
    final r = HostRunner.fromJson({
      'id': 'claude',
      'installed': false,
      'signedIn': false,
      'profiles': [
        {'id': 'work', 'signedIn': false},
        {'id': 'home'},
      ],
    });
    expect((r.installed, r.signedOut), (false, true));
    expect(r.profiles.map((p) => p.signedOut), [true, false]);
    final plain = HostRunner.fromJson({'id': 'codex'});
    expect((plain.installed, plain.signedOut), (true, false));
  });
}
