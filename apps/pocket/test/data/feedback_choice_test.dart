import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/data/feedback_choice.dart';

import '../support/fake_security.dart';

void main() {
  late InMemorySecureStore store;

  setUp(() => store = InMemorySecureStore());

  test('a fresh install has both on', () async {
    final choice = FeedbackChoice(store);
    await choice.load();
    expect(choice.sound, isTrue);
    expect(choice.haptics, isTrue);
  });

  test('a switch turned off survives a relaunch, and tells its listeners', () async {
    final choice = FeedbackChoice(store);
    await choice.load();
    var told = 0;
    choice.addListener(() => told++);
    choice.sound = false;
    choice.haptics = false;
    choice.haptics = false;
    expect(told, 2, reason: 'the same value twice is not a change');
    await Future<void>.delayed(Duration.zero);

    final again = FeedbackChoice(store);
    await again.load();
    expect(again.sound, isFalse);
    expect(again.haptics, isFalse);
  });

  test('volume starts full, is kept between 0 and 1, and survives a relaunch', () async {
    final choice = FeedbackChoice(store);
    await choice.load();
    expect(choice.volume, 1);
    choice.volume = 1.4;
    expect(choice.volume, 1);
    choice.volume = 0.35;
    await Future<void>.delayed(Duration.zero);

    final again = FeedbackChoice(store);
    await again.load();
    expect(again.volume, closeTo(0.35, 0.001));
  });
}
