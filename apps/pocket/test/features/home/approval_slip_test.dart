import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/home/widgets/needs_you.dart';
import 'package:lotus_pocket/features/home/widgets/slide_to_answer.dart';
import 'package:lotus_pocket/models/approval.dart';
import 'package:lotus_pocket/models/host_id.dart';

final merge = Approval(
  host: const HostId('mac'),
  id: 'gate-1',
  chat: 'LotusBot',
  at: DateTime.utc(2026, 12, 8, 12),
  tool: 'lotus_chat_merge',
  title: 'Merge “Fix login” into this chat\'s branch',
  target: 'Fix login',
  reason: 'The verifier passed it.',
  avatar: '🦉',
);

/// LotusBot cards on Home (#392): Approve or Reject by sliding, and nothing opens the chat.
void main() {
  late List<(String, bool)> decided;

  setUp(() => decided = []);

  Widget app({bool offline = false, bool settles = true}) => MaterialApp(
    theme: buildAppTheme(),
    home: Scaffold(
      body: NeedsYou(
        waiting: const [],
        onOpen: (_) => fail('an approval slip opens nothing'),
        where: (_) => '',
        approvals: [merge],
        approvalWhere: (_) => 'mac',
        approvalOffline: (_) => offline,
        now: () => DateTime.utc(2026, 12, 8, 12, 2),
        onDecide: (_, card, {required approve}) async {
          decided.add((card.id, approve));
          return settles;
        },
      ),
    ),
  );

  Future<void> slide(WidgetTester tester, double fraction) async {
    final track = tester.getRect(find.byType(SlideToAnswer));
    await tester.dragFrom(track.center, Offset(((track.width - 40) / 2 - 4) * fraction, 0));
    await tester.pumpAndSettle();
  }

  testWidgets('shows who asks, what would happen, why, and how long it has waited', (tester) async {
    await tester.pumpWidget(app());
    expect(find.text('LotusBot'), findsOneWidget);
    expect(find.text('🦉'), findsOneWidget);
    expect(find.text('mac · 2m'), findsOneWidget);
    expect(find.text('Merge “Fix login” into this chat\'s branch'), findsOneWidget);
    expect(find.text('The verifier passed it.'), findsOneWidget);
    expect(find.text('Approve'), findsOneWidget);
    expect(find.text('Reject'), findsOneWidget);
  });

  testWidgets('sliding right approves and sliding left rejects', (tester) async {
    await tester.pumpWidget(app(settles: false));
    await slide(tester, 0.9);
    await slide(tester, -0.9);
    expect(decided, [('gate-1', true), ('gate-1', false)]);
  });

  testWidgets('tapping the card does nothing', (tester) async {
    await tester.pumpWidget(app());
    await tester.tap(find.text('LotusBot'));
    await tester.pumpAndSettle();
    expect(decided, isEmpty);
  });

  testWidgets('a machine that is not answering gets no slider', (tester) async {
    await tester.pumpWidget(app(offline: true));
    expect(find.byType(SlideToAnswer), findsNothing);
    expect(find.text('Needs connection'), findsOneWidget);
  });
}
