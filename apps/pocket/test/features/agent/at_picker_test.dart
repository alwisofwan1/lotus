import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/at_filter.dart';
import 'package:lotus_pocket/features/agent/prompt_tools.dart';
import 'package:lotus_pocket/features/agent/widgets/prompt_box.dart';
import 'package:lotus_pocket/models/file_mention.dart';

const _agent = MentionAgent(name: 'reviewer', description: 'Reviews a diff before it ships');

const _top = FileMentions(
  total: 5,
  files: [FileHit(path: 'lib/', dir: true), FileHit(path: 'README.md', dir: false)],
  changed: [ChangedMark(path: 'lib/auth.dart', mark: 'M'), ChangedMark(path: 'old.md', mark: 'D')],
  agents: [_agent],
  hostSupports: true,
);

const _lib = FileMentions(
  total: 5,
  files: [FileHit(path: 'lib/ui/', dir: true), FileHit(path: 'lib/auth.dart', dir: false)],
  changed: [],
  agents: [],
  hostSupports: true,
);

const _search = FileMentions(
  total: 5,
  files: [FileHit(path: 'lib/auth.dart', dir: false)],
  changed: [],
  agents: [],
  hostSupports: true,
);

TextEditingValue _at(String text, [int? caret]) =>
    TextEditingValue(text: text, selection: TextSelection.collapsed(offset: caret ?? text.length));

void main() {
  group('atToken', () {
    test('is the @word the caret is in, at the start or after a space', () {
      final t = atToken(_at('fix @li'))!;
      expect((t.start, t.end, t.query), (4, 7, 'li'));
      expect(atToken(_at('@'))!.isFolder, isTrue);
      expect(atToken(_at('@lib/'))!.isFolder, isTrue);
      expect(atToken(_at('@lib'))!.isFolder, isFalse);
    });

    test('an email, a finished word, or a caret elsewhere is not one', () {
      expect(atToken(_at('dev@example.com')), isNull);
      expect(atToken(_at('@lib done')), isNull);
      expect(atToken(_at('fix @lib now', 2)), isNull);
    });
  });

  group('atRows', () {
    test('the top: changed (no deletes), picked here, files, then agents', () {
      final rows = atRows(_top, atToken(_at('@'))!, recent: ['README.md']);
      expect([for (final r in rows) r.insert], ['lib/auth.dart', 'README.md', 'lib/', 'agent-reviewer']);
      expect([for (final r in rows) r.section], ['Changed', 'Picked here', 'Files', 'Agents']);
      expect(rows.first.mark, 'M');
      expect(rows[2].mark, '▸');
    });

    test('a folder lists its entries by name, without the folder again', () {
      final rows = atRows(_lib, atToken(_at('@lib/'))!);
      expect([for (final r in rows) (r.name, r.detail)], [('ui/', ''), ('auth.dart', '')]);
    });

    test('a typed word marks where it matched the name', () {
      final row = atRows(_search, atToken(_at('@th'))!).single;
      expect((row.name, row.detail, row.at, row.length), ('auth.dart', 'lib', 2, 2));
    });
  });

  group('the box', () {
    late TextEditingController draft;
    late FocusNode focus;
    late List<String> asks;

    setUp(() {
      draft = TextEditingController();
      focus = FocusNode();
      asks = [];
    });

    tearDown(() {
      draft.dispose();
      focus.dispose();
    });

    Future<FileMentions?> answer({String q = '', String dir = ''}) async {
      asks.add(q.isEmpty ? 'dir:$dir' : 'q:$q');
      if (q.isNotEmpty) return _search;
      return dir == 'lib/' ? _lib : _top;
    }

    Future<void> show(WidgetTester tester, {LoadMentions? load}) => tester.pumpWidget(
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
                  loadMentions: load ?? answer,
                ),
              ),
            ),
          ),
        );

    Future<void> type(WidgetTester tester, String text) async {
      await tester.enterText(find.byType(TextField), text);
      await tester.pump(const Duration(milliseconds: 200));
      await tester.pump();
    }

    testWidgets('an @ opens the top: changed files and agents', (tester) async {
      await show(tester);
      await type(tester, 'fix @');

      expect(find.byKey(const ValueKey('at-list')), findsOneWidget);
      expect(find.text('CHANGED'), findsOneWidget);
      expect(find.text('AGENTS'), findsOneWidget);
      expect(find.text('5 files'), findsOneWidget);
    });

    testWidgets('a folder opens in place, and ‹ goes back up', (tester) async {
      await show(tester);
      await type(tester, '@');
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('at-lib/')));
      await tester.pump();
      await tester.pump();

      expect(draft.text, '@lib/');
      expect(find.text('2 in lib/'), findsOneWidget);
      expect(asks, ['dir:', 'dir:lib/']);

      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('at-up')));
      await tester.pump();
      await tester.pump();
      expect(draft.text, '@');
    });

    testWidgets('a file goes in with a space after it and closes the list', (tester) async {
      await show(tester);
      await type(tester, 'look at @th');
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('at-lib/auth.dart')));
      await tester.pump();

      expect(draft.text, 'look at @lib/auth.dart ');
      expect(find.byKey(const ValueKey('at-list')), findsNothing);
    });

    testWidgets('an agent goes in as @agent-name', (tester) async {
      await show(tester);
      await type(tester, '@');
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('at-agent-reviewer')));
      await tester.pump();

      expect(draft.text, '@agent-reviewer ');
    });

    testWidgets('typing waits for a pause before it asks', (tester) async {
      await show(tester);
      for (final text in ['@a', '@au', '@aut']) {
        await tester.enterText(find.byType(TextField), text);
        await tester.pump(const Duration(milliseconds: 50));
      }
      await tester.pump(const Duration(milliseconds: 200));
      expect(asks, ['q:aut']);
    });

    // The phone's keyboard closed while typing or deleting inside `@word`: each time the list
    // came or went, the field was built anew and lost focus.
    testWidgets('the field keeps focus and its state while the list comes and goes', (tester) async {
      await show(tester);
      await tester.showKeyboard(find.byType(TextField));
      final field = tester.state<EditableTextState>(find.byType(EditableText));

      for (final text in ['fix @', 'fix @l', 'fix @lib/', 'fix @li', 'fix @lib done', 'fix @', 'fix ']) {
        await tester.enterText(find.byType(TextField), text);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));
        expect(focus.hasFocus, isTrue, reason: text);
        expect(tester.state<EditableTextState>(find.byType(EditableText)), same(field), reason: text);
      }
    });

    testWidgets('a slow folder keeps the last list up until it answers', (tester) async {
      final slow = Completer<FileMentions?>();
      await show(tester, load: ({String q = '', String dir = ''}) => dir == 'lib/' ? slow.future : answer(q: q, dir: dir));
      await type(tester, '@');
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('at-lib/')));
      await tester.pump();

      expect(find.byKey(const ValueKey('at-list')), findsOneWidget);
      slow.complete(_lib);
      await tester.pumpAndSettle();
      expect(find.text('2 in lib/'), findsOneWidget);
    });

    testWidgets('typing narrows the last answer before the next one comes', (tester) async {
      await show(tester);
      await type(tester, '@');
      await tester.enterText(find.byType(TextField), '@READ');
      await tester.pump();

      expect(find.byKey(const ValueKey('at-README.md')), findsOneWidget);
      expect(find.byKey(const ValueKey('at-lib/')), findsNothing);
      await tester.pump(const Duration(milliseconds: 200));
    });

    testWidgets('a host with no list keeps @ a plain character', (tester) async {
      await show(tester, load: ({String q = '', String dir = ''}) async => null);
      await type(tester, '@');

      expect(find.byKey(const ValueKey('at-list')), findsNothing);
      expect(draft.text, '@');
    });
  });
}
