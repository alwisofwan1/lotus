import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/agent/wheel_lane.dart';

void main() {
  test('sends without waiting for the previous answer, up to the limit', () async {
    final calls = <Completer<void>>[];
    final sent = <String>[];
    final lane = WheelLane((data) {
      sent.add(data);
      final c = Completer<void>();
      calls.add(c);
      return c.future;
    }, inFlight: 2);

    lane
      ..add('a')
      ..add('b')
      ..add('c')
      ..add('d');
    expect(sent, ['a', 'b'], reason: 'two at once, nothing waits on the first');

    calls.first.complete();
    await Future<void>.delayed(Duration.zero);
    expect(sent, ['a', 'b', 'cd'], reason: 'what queued meanwhile goes as one batch');
    lane.dispose();
  });

  test('a failed send frees its slot', () async {
    final sent = <String>[];
    final lane = WheelLane((data) async {
      sent.add(data);
      throw StateError('offline');
    }, inFlight: 1)
      ..add('a');
    await Future<void>.delayed(Duration.zero);
    lane.add('b');
    await Future<void>.delayed(Duration.zero);
    expect(sent, ['a', 'b']);
    lane.dispose();
  });
}
