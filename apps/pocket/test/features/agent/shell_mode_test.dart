import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/prompt_draft.dart';
import 'package:lotus_pocket/features/agent/prompt_send.dart';
import 'package:lotus_pocket/features/agent/prompt_tools.dart';
import 'package:lotus_pocket/features/agent/widgets/prompt_box.dart';
import 'package:lotus_pocket/features/agent/widgets/shell_note.dart';

void main() {
  late PromptDraft draft;
  late FocusNode focus;
  late int sent;

  setUp(() {
    draft = PromptDraft();
    focus = FocusNode();
    sent = 0;
  });

  tearDown(() {
    draft.dispose();
    focus.dispose();
  });

  Future<void> show(WidgetTester tester, {bool shellMode = true, PromptState state = PromptState.idle}) =>
      tester.pumpWidget(
        MaterialApp(
          theme: buildAppTheme(),
          home: Scaffold(
            body: Align(
              alignment: Alignment.bottomCenter,
              child: PromptBox(
                controller: draft,
                focusNode: focus,
                title: 'Atlas',
                agent: 'claude',
                state: state,
                tools: promptTools(shellMode ? 'claude' : 'gemini', state, failed: false),
                sending: false,
                onSend: () => sent++,
                onKey: (_) {},
                onRawKeys: () {},
                onHide: () {},
                shellMode: shellMode,
                folder: '/home/dev/workspace/orbit',
              ),
            ),
          ),
        ),
      );

  TextField field(WidgetTester tester) => tester.widget<TextField>(find.byType(TextField));

  testWidgets('typing ! first turns the box into a shell: no ❯, a note, exit, plain keyboard', (tester) async {
    await show(tester);
    await tester.showKeyboard(find.byType(TextField));
    await tester.enterText(find.byType(TextField), '!');
    await tester.pumpAndSettle();

    expect(find.text('❯'), findsNothing);
    expect(find.text(' · shell'), findsOneWidget);
    expect(find.byKey(const ValueKey('shell-hint')), findsOneWidget);
    expect(find.byKey(const ValueKey('shell-note')), findsOneWidget);
    expect(find.textContaining('~/workspace/orbit', findRichText: true), findsOneWidget);
    expect(find.bySemanticsLabel('Leave shell mode'), findsOneWidget);
    expect(find.bySemanticsLabel('Command'), findsNothing);
    expect(field(tester).autocorrect, isFalse);
    expect(field(tester).textCapitalization, TextCapitalization.none);
  });

  testWidgets('a lone ! cannot be sent; a command can, as typed', (tester) async {
    await show(tester);
    await tester.enterText(find.byType(TextField), '!');
    await tester.pump();
    await tester.tap(find.bySemanticsLabel('Send'));
    expect(sent, 0);

    await tester.enterText(find.byType(TextField), '!git status');
    await tester.pump();
    await tester.tap(find.bySemanticsLabel('Send'));
    expect(sent, 1);
    // The two writes a live Claude pane was seen to run (2026-12-01).
    expect(promptWrites(draft.text, bracketed: false), ['!git status', '\r']);
  });

  testWidgets('the ! tool puts ! first, and exit takes it away, keeping the command', (tester) async {
    await show(tester);
    await tester.enterText(find.byType(TextField), 'ls -la');
    await tester.pump();
    await tester.tap(find.bySemanticsLabel('Shell command'));
    await tester.pumpAndSettle();
    expect(draft.text, '!ls -la');

    await tester.tap(find.bySemanticsLabel('Leave shell mode'));
    await tester.pumpAndSettle();
    expect(draft.text, 'ls -la');
    expect(find.text('❯'), findsOneWidget);
  });

  testWidgets('Backspace on the ! leaves the mode, and the field keeps focus', (tester) async {
    await show(tester);
    await tester.showKeyboard(find.byType(TextField));
    final state = tester.state<EditableTextState>(find.byType(EditableText));
    await tester.enterText(find.byType(TextField), '!');
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '');
    await tester.pumpAndSettle();

    expect(find.text('❯'), findsOneWidget);
    expect(find.byKey(const ValueKey('shell-note')), findsNothing);
    expect(focus.hasFocus, isTrue);
    expect(tester.state<EditableTextState>(find.byType(EditableText)), same(state));
  });

  testWidgets('while the agent works, stop stays beside exit', (tester) async {
    await show(tester, state: PromptState.working);
    await tester.enterText(find.byType(TextField), '!pwd');
    await tester.pump();

    expect(find.bySemanticsLabel('Stop'), findsOneWidget);
    expect(find.bySemanticsLabel('Leave shell mode'), findsOneWidget);
  });

  testWidgets('a runner with no shell mode keeps ! a plain character', (tester) async {
    await show(tester, shellMode: false);
    await tester.enterText(find.byType(TextField), '!pwd');
    await tester.pump();

    expect(find.text('❯'), findsOneWidget);
    expect(find.text(' · shell'), findsNothing);
  });

  test('a home folder reads as ~', () {
    expect(ShellNote.short('/home/dev/workspace/orbit'), '~/workspace/orbit');
    expect(ShellNote.short('/Users/dev/acme-web'), '~/acme-web');
    expect(ShellNote.short('/srv/acme-api'), '/srv/acme-api');
  });
}
