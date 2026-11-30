import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/data/output_buffer.dart';
import 'package:lotus_pocket/features/agent/widgets/key_bar.dart';
import 'package:lotus_pocket/features/agent/widgets/prompt_box.dart';
import 'package:lotus_pocket/features/agent/widgets/raw_terminal.dart';
import 'package:lotus_pocket/models/host_event.dart';
import 'package:lotus_pocket/models/host_id.dart';
import 'package:xterm/xterm.dart';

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

  Future<void> show(WidgetTester tester, {String provider = 'claude'}) => tester.pumpWidget(MaterialApp(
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
              prompt: PromptLink(
                draft: draft,
                title: 'Atlas',
                agent: 'claude',
                state: PromptState.idle,
                rows: 4,
                rawKeys: rawKeys,
                onRawKeys: () => setState(() => rawKeys = !rawKeys),
                send: (writes) async {
                  sent.add(writes);
                  return sendOk;
                },
              ),
            ),
          ),
        ),
      ));

  Finder button(String label) => find.bySemanticsLabel(label);

  testWidgets('keys on show the prompt box, not the key bar, and the terminal takes no IME',
      (tester) async {
    await show(tester);
    await tester.pump();

    expect(find.byType(PromptBox), findsOne);
    expect(find.byType(KeyBar), findsNothing);
    expect(tester.widget<TerminalView>(find.byType(TerminalView)).readOnly, isTrue);
  });

  testWidgets('send hands over the text, then Enter, and clears the box', (tester) async {
    await show(tester);
    await tester.enterText(find.byType(TextField), 'fix the tests');
    await tester.pump();

    await tester.tap(button('Send'));
    await tester.pump();

    expect(sent, [
      ['fix the tests', '\r'],
    ]);
    expect(draft.text, isEmpty);
  });

  testWidgets('a failed send keeps the text and says so', (tester) async {
    sendOk = false;
    await show(tester);
    await tester.enterText(find.byType(TextField), 'fix the tests');
    await tester.pump();

    await tester.tap(button('Send'));
    await tester.pump();

    expect(draft.text, 'fix the tests');
    expect(find.textContaining('not sent'), findsOne);
  });

  testWidgets('a tool puts its text in the box and sends nothing', (tester) async {
    await show(tester);
    await tester.tap(button('Command'));
    await tester.pump();

    expect(draft.text, '/');
    expect(sent, isEmpty);
    expect(keys, isEmpty);
  });

  testWidgets('raw keys bring the key bar back, and the draft stays', (tester) async {
    await show(tester);
    await tester.enterText(find.byType(TextField), 'half typed');
    await tester.tap(button('Raw keys'));
    await tester.pump();

    expect(find.byType(PromptBox), findsNothing);
    expect(find.byType(KeyBar), findsOne);
    expect(draft.text, 'half typed');
  });

  testWidgets('a runner without Claude tools gets esc and ^C, sent as keys', (tester) async {
    await show(tester, provider: 'codex');
    await tester.tap(button('Interrupt'));
    await tester.pump();

    expect(keys, ['\x03']);
    expect(button('Command'), findsNothing);
  });
}
