import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/prompt_tools.dart';
import 'package:lotus_pocket/features/agent/slash_filter.dart';
import 'package:lotus_pocket/features/agent/widgets/prompt_box.dart';
import 'package:lotus_pocket/models/slash_command.dart';

const _commands = [
  SlashCommand(name: 'release', description: 'Cut a release build', hint: '[version]', source: SlashSource.project),
  SlashCommand(name: 'tdd', description: 'Red, green, refactor', source: SlashSource.skill),
  SlashCommand(name: 'standup', description: "Write today's standup", source: SlashSource.user),
  SlashCommand(name: 'review', description: 'Review a pull request', hint: '[PR number]', source: SlashSource.builtIn),
  SlashCommand(name: 'compact', description: 'Shrink the conversation', source: SlashSource.builtIn),
  SlashCommand(name: 'code-review', description: 'Review a branch', source: SlashSource.skill),
];

void main() {
  group('slashQuery', () {
    test('is what follows the slash while the box holds only a name', () {
      expect(slashQuery('/re'), 're');
      expect(slashQuery('/'), '');
      expect(slashQuery('/review 12'), isNull);
      expect(slashQuery('fix /re'), isNull);
    });
  });

  group('slashRows', () {
    List<String> names(List<SlashRow> rows) => [for (final r in rows) r.command.name];

    test('before typing: recent first, then one group per source', () {
      final rows = slashRows(_commands, '', recent: ['compact']);
      expect(names(rows), ['compact', 'release', 'standup', 'tdd', 'code-review', 'review']);
      expect([for (final r in rows) r.section], ['Recent', 'This project', 'Yours', 'Skills', null, 'Built-in']);
    });

    test('typed: name prefix, then name inside, then a description word', () {
      final rows = slashRows(_commands, 're');
      expect(names(rows), ['release', 'review', 'code-review', 'tdd']);
      expect(rows.first.section, isNull);
      expect((rows[2].at, rows[2].length), (5, 2));
    });

    test('a recent command leads its prefix matches', () {
      expect(names(slashRows(_commands, 're', recent: ['review'])).take(2), ['review', 'release']);
    });

    test('remembers the last five per runner, newest first', () {
      for (final n in ['a', 'b', 'c', 'd', 'e', 'f', 'b']) {
        SlashRecent.note('test-runner', n);
      }
      expect(SlashRecent.of('test-runner'), ['b', 'f', 'e', 'd', 'c']);
    });
  });

  group('the box', () {
    late TextEditingController draft;
    late FocusNode focus;

    setUp(() {
      draft = TextEditingController();
      focus = FocusNode();
    });

    tearDown(() {
      draft.dispose();
      focus.dispose();
    });

    Future<void> show(WidgetTester tester, {Future<List<SlashCommand>?> Function()? load}) => tester.pumpWidget(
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
                  state: PromptState.idle,
                  tools: promptTools('claude', PromptState.idle, failed: false),
                  sending: false,
                  onSend: () {},
                  onKey: (_) {},
                  onRawKeys: () {},
                  onHide: () {},
                  loadCommands: load ?? () async => _commands,
                ),
              ),
            ),
          ),
        );

    testWidgets('a / opens the list, grouped', (tester) async {
      await show(tester);
      await tester.enterText(find.byType(TextField), '/');
      await tester.pump();
      await tester.pump();

      expect(find.byKey(const ValueKey('slash-list')), findsOneWidget);
      expect(find.text('THIS PROJECT'), findsOneWidget);
      expect(find.text('6 commands'), findsOneWidget);
    });

    testWidgets('typing filters, and a tap puts the command in the box without sending', (tester) async {
      await show(tester);
      await tester.enterText(find.byType(TextField), '/rev');
      await tester.pump();
      await tester.pump();

      expect(find.byKey(const ValueKey('slash-/release')), findsNothing);
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('slash-/review')));
      await tester.pump();

      expect(draft.text, '/review ');
      expect(find.byKey(const ValueKey('slash-list')), findsNothing);
      expect(find.byKey(const ValueKey('slash-hint')), findsOneWidget);

      await tester.enterText(find.byType(TextField), '/review 12');
      await tester.pump();
      expect(find.byKey(const ValueKey('slash-hint')), findsNothing);
    });

    testWidgets('no match says ↑ still sends it', (tester) async {
      await show(tester);
      await tester.enterText(find.byType(TextField), '/deplo');
      await tester.pump();
      await tester.pump();

      expect(find.textContaining('↑ sends it as you typed it'), findsOneWidget);
    });

    testWidgets('a host with no list keeps / a plain slash', (tester) async {
      await show(tester, load: () async => null);
      await tester.enterText(find.byType(TextField), '/');
      await tester.pump();
      await tester.pump();

      expect(find.byKey(const ValueKey('slash-list')), findsNothing);
      expect(draft.text, '/');
    });

    testWidgets('the list is asked for once, not on every keystroke', (tester) async {
      var asked = 0;
      await show(tester, load: () async {
        asked++;
        return _commands;
      });
      for (final text in ['/', '/r', '/re', '/rev']) {
        await tester.enterText(find.byType(TextField), text);
        await tester.pump();
      }
      expect(asked, 1);
    });
  });
}
