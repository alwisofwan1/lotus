import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/data/mutation_outcome.dart';
import 'package:lotus_pocket/data/output_buffer.dart';
import 'package:lotus_pocket/hosts/host_failure.dart';
import 'package:lotus_pocket/features/agent/widgets/terminal_dock.dart';
import 'package:lotus_pocket/features/agent/widgets/terminal_look.dart';
import 'package:lotus_pocket/features/agent/widgets/prompt_box.dart';
import 'package:lotus_pocket/features/agent/widgets/raw_terminal.dart';
import 'package:lotus_pocket/models/host_event.dart';
import 'package:lotus_pocket/models/host_id.dart';

const HostId mac = HostId('mac');
const macPane = CellRef(mac, 'p-1');

void main() {
  late StreamController<HostEvent> events;
  late OutputBuffer buffer;
  late TextEditingController draft;
  late List<List<String>> sent;
  late List<String> keys;
  var live = true;
  var rawKeys = false;
  var sendOk = true;

  setUp(() {
    events = StreamController<HostEvent>.broadcast();
    buffer = OutputBuffer(events.stream)..watch(macPane);
    draft = TextEditingController();
    sent = [];
    keys = [];
    live = true;
    rawKeys = false;
    sendOk = true;
  });

  tearDown(() async {
    draft.dispose();
    buffer.dispose();
    await events.close();
  });

  Future<void> show(
    WidgetTester tester, {
    String provider = 'claude',
    PromptState state = PromptState.idle,
    Widget? answers,
    String? agent = 'claude',
  }) => tester.pumpWidget(MaterialApp(
        theme: buildAppTheme(),
        home: Scaffold(
          body: StatefulBuilder(
            builder: (context, setState) => RawTerminal(
              buffer: buffer,
              cell: macPane,
              provider: provider,
              live: live,
              onToggleLive: () => setState(() => live = !live),
              onInput: (data) async => keys.add(data),
              answers: answers,
              prompt: PromptLink(
                draft: draft,
                title: 'Atlas',
                agent: agent,
                state: state,
                rows: 4,
                rawKeys: rawKeys,
                onRawKeys: () => setState(() => rawKeys = !rawKeys),
                send: (writes) async {
                  sent.add(writes);
                  return sendOk ? const MutationSent() : const MutationUnreachable(TailnetDown());
                },
              ),
            ),
          ),
        ),
      ));

  Finder button(String label) => find.bySemanticsLabel(label);

  testWidgets('keys off on an agent pane: the box stays as one line, the dock is gone', (tester) async {
    live = false;
    await show(tester);
    await tester.pump();

    expect(find.byType(PromptBox), findsOne);
    expect(find.byType(TextField), findsNothing);
    expect(find.byType(TerminalDock), findsNothing);
    expect(find.text('Message Atlas'), findsOne);
    expect(tester.getSize(find.byType(PromptBox)).height, PromptBox.closedHeight);
  });

  testWidgets('a tap on the line opens the box and focuses the field', (tester) async {
    live = false;
    await show(tester);
    await tester.tap(find.byKey(const ValueKey('prompt-line')));
    await tester.pumpAndSettle();

    expect(live, isTrue);
    expect(find.byType(TextField), findsOne);
    final field = tester.widget<EditableText>(find.byType(EditableText));
    expect(field.focusNode.hasFocus, isTrue);
  });

  testWidgets('⌄ closes it back to one line, keeping the draft in grey', (tester) async {
    await show(tester);
    await tester.enterText(find.byType(TextField), 'mock the login call');
    await tester.tap(button('Hide keyboard'));
    await tester.pumpAndSettle();

    expect(live, isFalse);
    expect(find.byType(TextField), findsNothing);
    expect(find.text('mock the login call', findRichText: true), findsOne);
    expect(draft.text, 'mock the login call');
  });

  testWidgets('working: a red esc stop sends ESC without the keyboard', (tester) async {
    live = false;
    await show(tester, state: PromptState.working);
    expect(find.text('Add to the queue', findRichText: true), findsOne);
    await tester.tap(button('Stop'));
    await tester.pumpAndSettle();

    expect(keys, ['\x1b']);
    expect(live, isFalse);
  });

  testWidgets('needs you: esc; idle: no tool at all', (tester) async {
    live = false;
    await show(tester, state: PromptState.asking);
    expect(button('Escape'), findsOne);
    expect(button('Stop'), findsNothing);

    await show(tester);
    expect(button('Escape'), findsNothing);
    expect(button('Stop'), findsNothing);
    expect(button('Command'), findsNothing);
  });

  testWidgets('⌕ opens find, Aa opens the text size panel above the box', (tester) async {
    live = false;
    await show(tester);
    await tester.tap(button('Text size and zoom'));
    await tester.pumpAndSettle();
    expect(find.byType(TerminalLook), findsOne);

    await tester.tap(button('Text size and zoom'));
    await tester.pumpAndSettle();
    expect(find.byType(TerminalLook), findsNothing);

    await tester.tap(button('Find in output'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('prompt-line')), findsOne);
  });

  testWidgets('a plain shell keeps the dock', (tester) async {
    live = false;
    await show(tester, agent: null);
    await tester.pump();

    expect(find.byType(PromptBox), findsNothing);
    expect(find.byType(TerminalDock), findsOne);
  });
}
