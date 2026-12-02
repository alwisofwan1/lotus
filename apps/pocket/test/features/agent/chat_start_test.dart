import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/widgets/chat_start.dart';
import 'package:lotus_pocket/models/cell.dart';
import 'package:lotus_pocket/models/host_id.dart';

Cell cell({String? sessionId, String? turn, bool alive = true, int? exitCode}) => Cell(
      host: const HostId('mac'),
      paneId: 'p-1',
      workspaceId: 'ws',
      agentType: 'codex',
      title: 'Kai',
      status: 'live',
      isAlive: alive,
      exitCode: exitCode,
      sessionId: sessionId,
      turn: turn,
    );

/// Chat before its first line says what the agent is doing (#359).
void main() {
  group('phaseOf', () {
    test('no session yet is starting, and slow once the page has waited', () {
      expect(phaseOf(cell(), slow: false), StartPhase.starting);
      expect(phaseOf(cell(), slow: true), StartPhase.slow);
    });

    test('an empty session id is still starting', () {
      expect(phaseOf(cell(sessionId: ''), slow: false), StartPhase.starting);
    });

    test('a session that is idle or reports no turn is ready', () {
      expect(phaseOf(cell(sessionId: 's', turn: 'idle'), slow: true), StartPhase.ready);
      expect(phaseOf(cell(sessionId: 's'), slow: false), StartPhase.ready);
    });

    test('a session mid-turn is working', () {
      expect(phaseOf(cell(sessionId: 's', turn: 'running'), slow: false), StartPhase.working);
    });

    test('an exited agent is never starting', () {
      expect(startingUp(cell(alive: false, exitCode: 0)), isFalse);
    });
  });

  group('ChatStart', () {
    var opened = 0;

    Future<void> show(WidgetTester tester, Cell c, {bool terminal = true}) async {
      await tester.pumpWidget(MaterialApp(
        theme: buildAppTheme(),
        home: Scaffold(
          body: ChatStart(
            cell: c,
            onRefresh: () async {},
            onOpenTerminal: terminal ? () => opened++ : null,
            slowAfter: const Duration(seconds: 20),
          ),
        ),
      ));
    }

    testWidgets('starting names the agent and the runner it is opening', (tester) async {
      await show(tester, cell());
      expect(find.text('Starting Kai'), findsOne);
      expect(find.text('Opening Codex'), findsOne);
      expect(find.textContaining('Nothing recorded'), findsNothing);
    });

    testWidgets('after 20 s it says it is slow and offers the terminal', (tester) async {
      opened = 0;
      await show(tester, cell());
      await tester.pump(const Duration(seconds: 21));

      expect(find.text('Kai is slow to start'), findsOne);
      await tester.tap(find.text('OPEN TERMINAL'));
      expect(opened, 1);
    });

    testWidgets('the session arriving turns it ready and stops the clock', (tester) async {
      await show(tester, cell());
      await show(tester, cell(sessionId: 's', turn: 'idle'));
      await tester.pump(const Duration(seconds: 21));

      expect(find.text('Kai is ready'), findsOne);
      expect(find.text('Kai is slow to start'), findsNothing);
    });

    /// A Chat agent has no terminal: a button to one would do nothing (#359).
    testWidgets('a Chat agent offers no terminal, slow or not', (tester) async {
      await show(tester, cell(), terminal: false);
      expect(find.text('RAW TERMINAL'), findsNothing);

      await tester.pump(const Duration(seconds: 21));
      expect(find.text('Kai is slow to start'), findsOne);
      expect(find.text('OPEN TERMINAL'), findsNothing);
      expect(find.textContaining('terminal'), findsNothing);
    });
  });
}
