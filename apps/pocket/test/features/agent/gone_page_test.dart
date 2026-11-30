import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/widgets/gone_page.dart';

void main() {
  late int backs;

  setUp(() => backs = 0);

  Widget page({
    GoneReason reason = GoneReason.closedElsewhere,
    bool countdown = true,
    bool canSwipe = true,
    String? agent = 'Fajar',
  }) =>
      MaterialApp(
        theme: buildAppTheme(),
        home: Scaffold(
          body: GonePage(
            agent: agent,
            agentType: 'claude',
            machine: 'Mac',
            reason: reason,
            countdown: countdown,
            canSwipe: canSwipe,
            onBack: () => backs++,
          ),
        ),
      );

  testWidgets('names the agent and where it was closed', (tester) async {
    await tester.pumpWidget(page());

    expect(find.text('CLAUDE · FAJAR'), findsOne);
    expect(find.text('Fajar was closed'), findsOne);
    expect(find.text('It was closed on Mac. Its transcript stays on the machine.'), findsOne);
  });

  testWidgets('says the machine was unpaired when that is why', (tester) async {
    await tester.pumpWidget(page(reason: GoneReason.unpaired));

    expect(find.text('Mac is not on this phone'), findsOne);
    expect(find.text('This phone was unpaired from Mac, so its agents are hidden here.'), findsOne);
  });

  testWidgets('goes back by itself after the countdown', (tester) async {
    await tester.pumpWidget(page());

    await tester.pump(GonePage.countdownFor - const Duration(milliseconds: 100));
    expect(backs, 0);
    await tester.pump(const Duration(milliseconds: 200));
    expect(backs, 1);
  });

  testWidgets('a touch stops the countdown and offers the swipe', (tester) async {
    await tester.pumpWidget(page());

    await tester.tap(find.text('Fajar was closed'));
    await tester.pump(GonePage.countdownFor * 2);

    expect(backs, 0);
    expect(find.text('Swipe to see the other agents.'), findsOne);
    expect(find.byType(CircularProgressIndicator), findsNothing);
  });

  testWidgets('no countdown when it was not the page in front', (tester) async {
    await tester.pumpWidget(page(countdown: false));
    await tester.pump(GonePage.countdownFor * 2);

    expect(backs, 0);
    expect(find.byType(CircularProgressIndicator), findsNothing);
  });

  testWidgets('the button goes back', (tester) async {
    await tester.pumpWidget(page(countdown: false));

    await tester.tap(find.text('Back to agents'));

    expect(backs, 1);
  });

  testWidgets('no swipe hint when there is nothing to swipe to', (tester) async {
    await tester.pumpWidget(page(canSwipe: false));

    await tester.tap(find.text('Fajar was closed'));
    await tester.pump();

    expect(find.text('Swipe to see the other agents.'), findsNothing);
  });

  testWidgets('without a name it still reads', (tester) async {
    await tester.pumpWidget(page(agent: null, countdown: false));

    expect(find.text('This agent was closed'), findsOne);
    expect(find.text('CLAUDE'), findsOne);
  });
}
