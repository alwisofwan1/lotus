import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/features/shared/tactile.dart';

/// The two settings switches as [Tactile] sees them: a haptics flag and a sound hook.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final buzzes = <String>[];
  final heard = <Cue>[];

  setUp(() {
    buzzes.clear();
    heard.clear();
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'HapticFeedback.vibrate') buzzes.add(call.arguments as String);
        return null;
      },
    );
    Tactile.haptics = true;
    Tactile.play = heard.add;
  });

  tearDown(() {
    Tactile.haptics = true;
    Tactile.play = null;
  });

  test('each verb buzzes and plays its own cue', () {
    Tactile.chose();
    Tactile.toggled();
    Tactile.sent();
    Tactile.answered();
    expect(heard, [Cue.select, Cue.toggle, Cue.send, Cue.done]);
    expect(buzzes, hasLength(4));
  });

  test('haptics off: the sound still plays, the buzz does not', () {
    Tactile.haptics = false;
    Tactile.sent();
    Tactile.reached(firm: true);
    expect(buzzes, isEmpty);
    expect(heard, [Cue.send]);
  });

  test('sounds off: no hook, so a cue is nothing', () {
    Tactile.play = null;
    Tactile.sound(Cue.tap);
    Tactile.chose();
    expect(heard, isEmpty);
    expect(buzzes, hasLength(1));
  });
}
