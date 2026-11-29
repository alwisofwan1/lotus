import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/settings/widgets/feedback_block.dart';

void main() {
  testWidgets('each switch reports its own flip and moves at once', (tester) async {
    final sound = <bool>[], haptics = <bool>[];
    await tester.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      home: Scaffold(
        body: FeedbackBlock(
          settings: FeedbackSettings(
            sound: true,
            haptics: true,
            onSound: sound.add,
            onHaptics: haptics.add,
          ),
        ),
      ),
    ));

    expect(find.text('Sound and haptics'), findsOne);
    await tester.tap(find.byType(Switch).first);
    await tester.pumpAndSettle();
    expect(sound, [false]);
    expect(haptics, isEmpty);
    expect(tester.widget<Switch>(find.byType(Switch).first).value, isFalse);

    await tester.tap(find.byType(Switch).last);
    await tester.pumpAndSettle();
    expect(haptics, [false]);
  });

  testWidgets('the volume slider moves the level, and rests while sounds are off', (tester) async {
    final levels = <double>[];
    Widget block({required bool sound}) => MaterialApp(
          theme: buildAppTheme(),
          home: Scaffold(
            body: FeedbackBlock(
              key: ValueKey(sound),
              settings: FeedbackSettings(
                sound: sound,
                haptics: true,
                onSound: (_) {},
                onHaptics: (_) {},
                volume: 1,
                onVolume: levels.add,
              ),
            ),
          ),
        );

    await tester.pumpWidget(block(sound: true));
    expect(find.text('100%'), findsOne);
    await tester.drag(find.byType(Slider), const Offset(-200, 0));
    await tester.pumpAndSettle();
    expect(levels, isNotEmpty);
    expect(levels.last, lessThan(1));

    await tester.pumpWidget(block(sound: false));
    expect(tester.widget<Slider>(find.byType(Slider)).onChanged, isNull);
  });
}
