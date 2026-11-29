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
}
