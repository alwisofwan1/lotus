import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/data/draft_keeper.dart';
import 'package:lotus_pocket/models/host_id.dart';

import '../support/fake_security.dart';

const mac = HostId('mac');
CellRef ref(String paneId) => CellRef(mac, paneId);

void main() {
  late InMemorySecureStore store;

  setUp(() => store = InMemorySecureStore());

  test('a terminal draft is its own, apart from Chat, and survives a relaunch', () async {
    final drafts = DraftKeeper(store, sleep: (_) async {});
    await drafts.load();
    await drafts.keep(ref('p-1'), 'chat words');
    await drafts.keep(ref('p-1'), 'git sta', lane: DraftLane.terminal);

    final again = DraftKeeper(store);
    await again.load();
    expect(again.draftFor(ref('p-1')), 'chat words');
    expect(again.draftFor(ref('p-1'), lane: DraftLane.terminal), 'git sta');
    expect(again.draftFor(ref('p-2'), lane: DraftLane.terminal), isNull);
  });

  test('sends are kept newest first, per pane, and survive a relaunch', () async {
    var now = DateTime(2026, 12, 1, 9);
    final sent = SentHistory(store, clock: () => now);
    await sent.remember(ref('p-1'), 'first');
    now = now.add(const Duration(minutes: 1));
    await sent.remember(ref('p-1'), 'second');
    await sent.remember(ref('p-2'), 'elsewhere');

    final again = SentHistory(store)..loadFrom(await store.readAll());
    expect([for (final l in again.to(ref('p-1'))) l.text], ['second', 'first']);
    expect(again.to(ref('p-1')).first.at, now);
    expect([for (final l in again.to(ref('p-2'))) l.text], ['elsewhere']);
  });

  test('the same text again moves up instead of showing twice', () async {
    final sent = SentHistory(store);
    await sent.remember(ref('p-1'), 'a');
    await sent.remember(ref('p-1'), 'b');
    await sent.remember(ref('p-1'), ' a ');
    expect([for (final l in sent.to(ref('p-1'))) l.text], ['a', 'b']);
  });

  test('only the last ${SentHistory.cap} are kept', () async {
    final sent = SentHistory(store);
    for (var i = 0; i < SentHistory.cap + 5; i++) {
      await sent.remember(ref('p-1'), 'm$i');
    }
    final lines = sent.to(ref('p-1'));
    expect(lines, hasLength(SentHistory.cap));
    expect(lines.first.text, 'm${SentHistory.cap + 4}');
  });

  test('a stored list that cannot be read is skipped, not fatal', () {
    final sent = SentHistory(store)..loadFrom({'sent:mac/p-1': 'not json'});
    expect(sent.to(ref('p-1')), isEmpty);
  });
}
