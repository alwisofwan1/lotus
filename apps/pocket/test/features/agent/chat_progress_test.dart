import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/turn_progress.dart';
import 'package:lotus_pocket/features/agent/widgets/chat_progress.dart';
import 'package:lotus_pocket/models/conversation.dart';

final _at = DateTime(2026, 8, 7, 14, 10);
var _seq = 0;

Part _tool(String kind, String title, {String status = 'completed', List<FileDiff> files = const []}) => ToolCallPart(
    id: 'c${_seq++}', ts: _at, seq: _seq, provenance: Provenance.native, toolCallId: 'c$_seq',
    toolName: kind, title: title, kind: kind, status: status, locations: const [], files: files);

TurnProgress _done(List<Part> parts) => TurnProgress.of(Turn(
    turnId: 't', startedAt: _at, parts: parts,
    endedAt: _at.add(const Duration(minutes: 1, seconds: 12)), stopReason: 'end_turn'));

Future<void> _pump(WidgetTester tester, Widget child) => tester.pumpWidget(MaterialApp(
      theme: buildAppTheme(),
      home: Scaffold(body: SizedBox(width: 390, child: child)),
    ));

void main() {
  test('the clock reads like a stopwatch', () {
    expect(clockOf(const Duration(seconds: 42)), '0:42');
    expect(clockOf(const Duration(minutes: 12, seconds: 5)), '12:05');
    expect(clockOf(const Duration(hours: 1, minutes: 2, seconds: 9)), '1:02:09');
    expect(clockOf(const Duration(seconds: -3)), '0:00');
  });

  test('a tool step says its kind in one word and names a path by its file', () {
    final p = _done([
      _tool('read', 'apps/pocket/lib/main.dart'),
      _tool('execute', 'flutter test test/data'),
      _tool('search', 'renewDevice'),
    ]);
    expect([for (final w in p.work) '${w.verb} ${w.target}'],
        ['Read main.dart', 'Run flutter test test/data', 'Search renewDevice']);
  });

  testWidgets('a finished turn is one quiet line until it is opened', (tester) async {
    var open = false;
    final p = _done([
      _tool('edit', 'lib/a.dart', files: const [FileDiff(path: 'lib/a.dart', op: 'edit', additions: 9, deletions: 2)]),
    ]);
    await _pump(tester, StatefulBuilder(
      builder: (context, set) => WorkedLine(progress: p, open: open, onToggle: () => set(() => open = !open)),
    ));

    expect(find.text('Worked for 1m 12s'), findsOneWidget);
    expect(find.text('a.dart'), findsNothing);

    await tester.tap(find.text('Worked for 1m 12s'));
    await tester.pumpAndSettle();
    expect(find.text('Edit'), findsOneWidget);
    expect(find.text('a.dart'), findsOneWidget);
    expect(find.textContaining('+9'), findsOneWidget);
    expect(find.textContaining('−2'), findsOneWidget);
  });

  testWidgets('a long turn shows its last steps and counts the rest', (tester) async {
    final p = _done([for (var i = 0; i < WorkSteps.shown + 5; i++) _tool('read', 'f$i.dart')]);
    await _pump(tester, WorkSteps(progress: p));
    expect(find.text('5 earlier'), findsOneWidget);
    expect(find.text('f4.dart'), findsNothing);
    expect(find.text('f5.dart'), findsOneWidget);
  });

  testWidgets('while it runs: what it does, and a clock that ticks', (tester) async {
    final started = DateTime.now().subtract(const Duration(seconds: 41));
    final p = TurnProgress.of(Turn(turnId: 't', startedAt: started, parts: [
      _tool('execute', 'flutter test', status: 'in_progress'),
    ]));
    await _pump(tester, WorkingLine(progress: p));

    expect(find.text('Running flutter test'), findsOneWidget);
    expect(find.textContaining(RegExp(r'^0:4[12]$')), findsOneWidget);
  });
}
