import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/data/mutation_outcome.dart';
import 'package:lotus_pocket/data/output_buffer.dart';
import 'package:lotus_pocket/hosts/host_failure.dart';
import 'package:lotus_pocket/data/sent_history.dart';
import 'package:lotus_pocket/features/agent/widgets/key_bar.dart';
import 'package:lotus_pocket/features/agent/widgets/prompt_box.dart';
import 'package:lotus_pocket/features/agent/widgets/raw_terminal.dart';
import 'package:lotus_pocket/models/host_event.dart';
import 'package:lotus_pocket/models/host_id.dart';
import 'package:lotus_pocket/models/server_event.dart';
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
  late List<SentLine> earlier;
  late ValueNotifier<bool> verifying;
  Completer<MutationOutcome>? hold;

  setUp(() {
    events = StreamController<HostEvent>.broadcast();
    buffer = OutputBuffer(events.stream)..watch(macPane);
    draft = TextEditingController();
    sent = [];
    keys = [];
    live = true;
    rawKeys = false;
    sendOk = true;
    earlier = [];
    verifying = ValueNotifier(false);
    hold = null;
  });

  tearDown(() async {
    draft.dispose();
    verifying.dispose();
    buffer.dispose();
    await events.close();
  });

  Future<void> show(
    WidgetTester tester, {
    String provider = 'claude',
    PromptState state = PromptState.idle,
    Widget? answers,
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
                agent: provider,
                state: state,
                rows: 4,
                rawKeys: rawKeys,
                onRawKeys: () => setState(() => rawKeys = !rawKeys),
                send: (writes) async {
                  sent.add(writes);
                  if (hold case final h?) return h.future;
                  return sendOk ? const MutationSent() : const MutationUnreachable(TailnetDown());
                },
                verifying: verifying,
                earlier: () => earlier,
                onSent: (text) => earlier = [(text: text, at: DateTime.now()), ...earlier],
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
    expect(find.textContaining('not sent, no connection'), findsOne);
  });

  group('#345', () {
    testWidgets('the title says the send waits for the fingerprint, then sending', (tester) async {
      hold = Completer();
      await show(tester);
      await tester.enterText(find.byType(TextField), 'fix the tests');
      await tester.pump();
      await tester.tap(button('Send'));
      await tester.pump();
      expect(find.textContaining('waiting for fingerprint'), findsNothing);

      verifying.value = true;
      await tester.pump();
      expect(find.textContaining('waiting for fingerprint'), findsOne);

      verifying.value = false;
      await tester.pump();
      expect(find.textContaining('waiting for fingerprint'), findsNothing);
      hold!.complete(const MutationSent());
      await tester.pump();
    });

    testWidgets('a cancelled fingerprint says so in the title', (tester) async {
      hold = Completer();
      await show(tester);
      await tester.enterText(find.byType(TextField), 'fix the tests');
      await tester.pump();
      await tester.tap(button('Send'));
      await tester.pump();
      hold!.complete(const MutationRefused());
      await tester.pump();
      expect(find.textContaining('not sent, check cancelled'), findsOne);
    });

    testWidgets('hardware Enter sends; Shift+Enter does not', (tester) async {
      await show(tester);
      await tester.enterText(find.byType(TextField), 'fix the tests');
      await tester.pump();

      await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
      await tester.pump();
      expect(sent, isEmpty);

      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(sent, [
        ['fix the tests', '\r'],
      ]);
    });

    testWidgets('hardware Enter in an empty box sends nothing', (tester) async {
      await show(tester);
      await tester.showKeyboard(find.byType(TextField));
      await tester.sendKeyEvent(LogicalKeyboardKey.enter);
      await tester.pump();
      expect(sent, isEmpty);
    });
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

  testWidgets('Codex gets the same tools as Claude (#345)', (tester) async {
    await show(tester, provider: 'codex');
    expect(button('Command'), findsOne);
    expect(button('File'), findsOne);
    expect(button('Shell command'), findsOne);

    await tester.enterText(find.byType(TextField), '!');
    await tester.pump();
    expect(find.textContaining('Codex sees the output'), findsOne);
  });

  testWidgets('a runner without agent tools gets esc and ^C, sent as keys', (tester) async {
    await show(tester, provider: 'gemini');
    await tester.tap(button('Interrupt'));
    await tester.pump();

    expect(keys, ['\x03']);
    expect(button('Command'), findsNothing);
  });

  testWidgets('working: esc stops it, the clock runs, and the field queues', (tester) async {
    var now = DateTime(2026);
    promptClock = () => now;
    addTearDown(() => promptClock = DateTime.now);
    await show(tester, state: PromptState.working);
    expect(find.textContaining('working 0:00'), findsOne);
    expect(find.text('Add to the queue'), findsOne);
    expect(button('Command'), findsNothing);

    now = now.add(const Duration(seconds: 74));
    await tester.pump(const Duration(seconds: 1));
    expect(find.textContaining('working 1:14'), findsOne);

    await tester.tap(button('Stop'));
    await tester.pump();
    expect(keys, ['\x1b']);
  });

  testWidgets('asking: esc is offered, and the field says it can answer too', (tester) async {
    await show(tester, state: PromptState.asking);
    expect(button('Escape'), findsOne);
    expect(find.text('Or tell Atlas what to do'), findsOne);
  });

  testWidgets('a failed send offers retry, which sends the same text again', (tester) async {
    sendOk = false;
    await show(tester);
    await tester.enterText(find.byType(TextField), 'fix the tests');
    await tester.pump();
    await tester.tap(button('Send'));
    await tester.pump();
    expect(button('Command'), findsNothing);

    sendOk = true;
    await tester.tap(button('Retry'));
    await tester.pump();

    expect(sent, [
      ['fix the tests', '\r'],
      ['fix the tests', '\r'],
    ]);
    expect(draft.text, isEmpty);
    expect(button('Command'), findsOne);
  });

  testWidgets('answers stay under the box while its keyboard is down', (tester) async {
    await show(tester, state: PromptState.asking, answers: const Text('1 Yes'));
    await tester.pump();
    expect(find.text('1 Yes'), findsOne);

    await tester.tap(find.byType(TextField));
    await tester.pump();
    expect(find.text('1 Yes'), findsNothing);
  });

  group('#343: what the pane does with a send', () {
    var offset = 0;
    setUp(() => offset = 0);
    final rule = '─' * 30;

    Future<void> out(WidgetTester tester, String chunk) async {
      events.add((mac, CellOutputEvent(paneId: 'p-1', chunk: chunk, byteOffset: offset)));
      offset += utf8.encode(chunk).length;
      // The cursor blink keeps fake time busy: step out of it for the delivery.
      await tester.runAsync(() => Future<void>.delayed(Duration.zero));
      await tester.pump();
      await tester.pump();
    }

    testWidgets('a send shows dim until the pane draws it, then goes', (tester) async {
      await show(tester);
      await out(tester, '$rule\r\n❯ \r\n$rule\r\n');
      await tester.enterText(find.byType(TextField), 'fix the tests');
      await tester.pump();
      await tester.tap(button('Send'));
      await tester.pump();
      expect(find.byKey(const ValueKey('pending-echo')), findsOne);

      await out(tester, '\x1b[2J\x1b[H> fix the tests\r\n$rule\r\n❯ \r\n$rule\r\n');
      expect(find.byKey(const ValueKey('pending-echo')), findsNothing);
    });

    testWidgets('a line-mode pane is looked at again while an echo waits', (tester) async {
      await show(tester, provider: 'bash');
      await tester.enterText(find.byType(TextField), 'ls -la');
      await tester.pump();
      await tester.tap(button('Send'));
      await tester.pump();
      await out(tester, r'$ ls -la' '\r\n');
      expect(find.byKey(const ValueKey('pending-echo')), findsOne);
      await tester.pump(const Duration(milliseconds: 450));
      expect(find.byKey(const ValueKey('pending-echo')), findsNothing);
    });

    testWidgets('an echo that never shows goes after a while', (tester) async {
      await show(tester);
      await tester.enterText(find.byType(TextField), 'fix the tests');
      await tester.pump();
      await tester.tap(button('Send'));
      await tester.pump();
      expect(find.byKey(const ValueKey('pending-echo')), findsOne);
      await tester.pump(const Duration(seconds: 13));
      expect(find.byKey(const ValueKey('pending-echo')), findsNothing);
    });

    testWidgets('the messages Claude holds are counted off the screen', (tester) async {
      var now = DateTime(2026, 12, 1, 9);
      queueClock = () => now;
      addTearDown(() => queueClock = DateTime.now);
      await show(tester, state: PromptState.working);
      const held = '\x1b[48;5;237m❯ q one\x1b[0m\r\n\r\n\x1b[48;5;237m❯ q two\x1b[0m\r\n';
      await out(tester, '\x1b[Hstory\r\n\r\n$held  ⎿  Queued · ctrl+x ctrl+s to send now\r\n');
      expect(find.text('2 queued'), findsOne);

      // A repaint can drop the rows for a frame: the count holds a moment, then goes.
      await out(tester, '\x1b[2J\x1b[H✻ Working…\r\n');
      expect(find.text('2 queued'), findsOne);
      now = now.add(const Duration(milliseconds: 1100));
      await out(tester, '\x1b[H✻ Working…\r\n');
      expect(find.textContaining('queued'), findsNothing);
    });

    testWidgets('text typed in the pane is offered: Clear sends ^U, Use takes it', (tester) async {
      await show(tester);
      await out(tester, '\x1b[H$rule\r\n❯ git sta\r\n$rule\r\n');
      expect(find.byKey(const ValueKey('pane-note')), findsOne);
      expect(find.text('git sta'), findsOne);

      await tester.tap(find.byKey(const ValueKey('pane-note-clear')));
      await tester.pump();
      expect(keys.last, '\x15');

      await tester.tap(find.byKey(const ValueKey('pane-note-use')));
      await tester.pump();
      expect(draft.text, 'git sta');
      expect(keys.last, '\x15');
    });

    testWidgets('a faint placeholder in the pane is not offered', (tester) async {
      await show(tester);
      await out(tester, '\x1b[H$rule\r\n❯ \x1b[2mTry "fix lint"\x1b[0m\r\n$rule\r\n');
      expect(find.byKey(const ValueKey('pane-note')), findsNothing);
    });
  });

  group('#344: ↑ earlier', () {
    Finder earlierButton() => find.bySemanticsLabel(RegExp('Earlier messages'));

    testWidgets('no history, no button', (tester) async {
      await show(tester);
      expect(earlierButton(), findsNothing);
    });

    testWidgets('a send is recorded, and the list fills the box without sending', (tester) async {
      await show(tester);
      await tester.enterText(find.byType(TextField), 'fix the tests');
      await tester.pump();
      await tester.tap(button('Send'));
      await tester.pump();
      expect(earlier.map((l) => l.text), ['fix the tests']);

      await tester.tap(earlierButton());
      await tester.pump();
      // The list grows in: let it land before a tap aims at a row.
      await tester.pump(const Duration(milliseconds: 400));
      expect(find.byKey(const ValueKey('earlier-list')), findsOne);

      await tester.tap(find.byKey(const ValueKey('earlier-0')));
      await tester.pump();
      expect(draft.text, 'fix the tests');
      expect(sent, hasLength(1), reason: 'a pick must never send');
      expect(find.byKey(const ValueKey('earlier-list')), findsNothing);
    });

    testWidgets('the list grows in the box: newest next to the field, the count on the border', (tester) async {
      final now = DateTime.now();
      earlier = [
        (text: 'newest', at: now),
        (text: 'older', at: now.subtract(const Duration(hours: 1))),
      ];
      await show(tester);
      await tester.tap(earlierButton());
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 400));

      final newest = tester.getTopLeft(find.byKey(const ValueKey('earlier-0'))).dy;
      final older = tester.getTopLeft(find.byKey(const ValueKey('earlier-1'))).dy;
      expect(newest, greaterThan(older), reason: 'oldest on top, newest next to the field');
      expect(newest, lessThan(tester.getTopLeft(find.byType(TextField)).dy));
      expect(find.text('2 earlier'), findsOne);
    });

    testWidgets('the button shows only while the box is empty', (tester) async {
      earlier = [(text: 'old', at: DateTime.now())];
      await show(tester);
      expect(earlierButton(), findsOne);
      await tester.enterText(find.byType(TextField), 'x');
      await tester.pump();
      expect(earlierButton(), findsNothing);
    });
  });
}
