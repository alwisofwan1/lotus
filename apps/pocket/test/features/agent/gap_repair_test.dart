import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/data/live_conversation.dart';
import 'package:lotus_pocket/features/agent/gap_repair.dart';
import 'package:lotus_pocket/models/conversation.dart';
import 'package:lotus_pocket/models/host_event.dart';
import 'package:lotus_pocket/models/host_id.dart';
import 'package:lotus_pocket/models/server_event.dart';

void main() {
  const mac = HostId('mac');
  const ref = CellRef(mac, 'p-1');
  late StreamController<HostEvent> events;
  late LiveConversation live;

  setUp(() {
    events = StreamController<HostEvent>.broadcast(sync: true);
    live = LiveConversation(events.stream)..follow([ref]);
  });
  tearDown(() => events.close());

  void truncate() => events.add((
        mac,
        const ConversationTruncatedFrame(paneId: 'p-1', requestedFromCursor: 0, oldestCursor: 9),
      ));

  test('a lost stretch of the conversation is read again once, and again after the next loss', () {
    var reads = 0;
    final repair = GapRepair(live: live, ref: ref, reload: () async {
      reads++;
      live.seed(ref, const <Turn>[]);
    });
    addTearDown(repair.dispose);

    truncate();
    expect(reads, 1);
    expect(live.hasGap(ref), isFalse);

    truncate();
    expect(reads, 2);
  });

  test('a read that cannot clear the gap does not loop', () {
    var reads = 0;
    final repair = GapRepair(live: live, ref: ref, reload: () async => reads++);
    addTearDown(repair.dispose);

    truncate();
    truncate();
    live.notifyListeners();
    expect(reads, 1);
  });
}
