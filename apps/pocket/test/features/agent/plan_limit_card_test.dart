import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/widgets/plan_limit_card.dart';
import 'package:lotus_pocket/models/cell.dart';

void main() {
  testWidgets('counts down an exhausted window and routes both actions', (
    tester,
  ) async {
    final reset = DateTime(2026, 11, 29, 14);
    var now = reset.subtract(const Duration(hours: 2, minutes: 13));
    var switched = false;
    DateTime? reminder;
    await tester.pumpWidget(
      MaterialApp(
        theme: buildAppTheme(),
        home: Scaffold(
          body: PlanLimitCard(
            agent: 'Kai',
            provider: 'Claude',
            usage: PlanWindow(
              status: 'rejected',
              window: 'five_hour',
              resetsAt: reset,
            ),
            now: () => now,
            onSwitchModel: () => switched = true,
            onNotify: (at) async {
              reminder = at;
              return true;
            },
          ),
        ),
      ),
    );
    expect(find.text('Claude limit reached'), findsOneWidget);
    expect(find.text('2h 13m'), findsOneWidget);
    await tester.tap(find.text('Switch model'));
    await tester.tap(find.text('Notify me'));
    await tester.pump();
    expect(switched, isTrue);
    expect(reminder, reset);
    expect(find.text('Reminder set'), findsOneWidget);

    now = reset;
    await tester.pump(const Duration(minutes: 1));
    expect(find.text('Claude limit reached'), findsNothing);
  });

  testWidgets('does not invent a reset time or offer to notify without one', (
    tester,
  ) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildAppTheme(),
        home: Scaffold(
          body: PlanLimitCard(
            agent: 'Kai',
            provider: 'Codex',
            usage: const PlanWindow(status: 'rejected', window: 'five_hour'),
            onNotify: (_) async => true,
          ),
        ),
      ),
    );
    expect(find.text('Codex limit reached'), findsOneWidget);
    expect(find.text('Notify me'), findsNothing);
    expect(
      find.text('Reset time unavailable. Kai keeps its place.'),
      findsOneWidget,
    );
  });
}
