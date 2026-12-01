import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/features/agent/shell_run.dart';
import 'package:lotus_pocket/features/agent/terminal_geometry.dart';
import 'package:lotus_pocket/features/agent/widgets/shell_run_lines.dart';
import 'package:lotus_pocket/features/agent/widgets/terminal_look.dart';
import 'package:lotus_pocket/features/agent/widgets/terminal_metrics.dart';

// What Claude writes for `!git status` (seen 2026-12-01), names replaced.
const _input = '<bash-input>git status</bash-input>';
const _output = '<bash-stdout>On branch main\n'
    "Your branch is up to date with 'origin/main'.\n\n"
    'Untracked files:\n'
    '  (use "git add &lt;file&gt;..." to include in what will be committed)\n'
    '\tshot.png\n\n'
    'nothing added to commit but untracked files present (use "git add" to track)</bash-stdout>'
    '<bash-stderr></bash-stderr>';

Widget _app(Widget child) =>
    MaterialApp(theme: buildAppTheme(), home: Scaffold(body: Align(alignment: Alignment.topCenter, child: child)));

void main() {
  group('reading the tags', () {
    test('the command half', () {
      final piece = ShellPiece.of(_input);
      expect(piece, isA<ShellCommand>());
      expect((piece! as ShellCommand).command, 'git status');
    });

    test('the output half, unescaped, stderr empty', () {
      final piece = ShellPiece.of(_output)! as ShellOutput;
      expect(piece.stdout, contains('git add <file>...'));
      expect(piece.stdout, isNot(contains('&lt;')));
      expect(piece.stderr, isEmpty);
      expect(piece.isEmpty, isFalse);
    });

    test('&amp;lt; stays &lt;: decoded once', () {
      final piece = ShellPiece.of('<bash-stdout>a &amp;lt; b</bash-stdout><bash-stderr></bash-stderr>')! as ShellOutput;
      expect(piece.stdout, 'a &lt; b');
    });

    test('nothing printed is empty; stderr alone is kept', () {
      expect((ShellPiece.of('<bash-stdout></bash-stdout><bash-stderr></bash-stderr>')! as ShellOutput).isEmpty, isTrue);
      final err = ShellPiece.of('<bash-stdout></bash-stdout><bash-stderr>cat: x: No such file</bash-stderr>')! as ShellOutput;
      expect(err.stderr, 'cat: x: No such file');
    });

    test('an ordinary prompt, or one that only mentions a tag, is not a run', () {
      expect(ShellPiece.of('fix the tests'), isNull);
      expect(ShellPiece.of('what does <bash-input>x</bash-input> mean?'), isNull);
      expect(ShellPiece.of('<bash-input>ls</bash-input> and more'), isNull);
    });
  });

  group('in Chat', () {
    testWidgets('the command is a mono bubble with !, no tags', (tester) async {
      await tester.pumpWidget(_app(ShellCommandBubble(command: ShellPiece.of(_input)! as ShellCommand)));
      expect(find.byKey(const ValueKey('shell-command')), findsOne);
      expect(find.text('!  git status', findRichText: true), findsOne);
      expect(find.textContaining('bash-input', findRichText: true), findsNothing);
    });

    testWidgets('long output folds to five lines, Show all opens it', (tester) async {
      await tester.pumpWidget(_app(ShellOutputWell(output: ShellPiece.of(_output)! as ShellOutput)));
      final folded = tester.getSize(find.byKey(const ValueKey('shell-output'))).height;
      expect(find.text('Show all 8 lines'), findsOne);

      await tester.tap(find.text('Show all 8 lines'));
      await tester.pump();
      expect(find.text('Show less'), findsOne);
      expect(tester.getSize(find.byKey(const ValueKey('shell-output'))).height, greaterThan(folded));
    });

    testWidgets('no output says so, with no copy', (tester) async {
      await tester.pumpWidget(_app(ShellOutputWell(
          output: ShellPiece.of('<bash-stdout></bash-stdout><bash-stderr></bash-stderr>')! as ShellOutput)));
      expect(find.text('no output'), findsOne);
      expect(find.bySemanticsLabel('Copy output'), findsNothing);
    });
  });

  group('the Aa card', () {
    testWidgets('one dot per size; a dot jumps there, the ends step and stop', (tester) async {
      var size = terminalFontSteps[terminalFontDefault];
      await tester.pumpWidget(_app(StatefulBuilder(
        builder: (context, setState) => TerminalLook(
          fit: TerminalFit.flow,
          zoom: TerminalZoom.fit,
          fontSize: size,
          onZoom: (_) {},
          onFontSize: (s) => setState(() => size = s),
        ),
      )));

      for (var i = 0; i < terminalFontSteps.length; i++) {
        expect(find.byKey(ValueKey('look-dot-$i')), findsOne);
      }
      expect(find.bySemanticsLabel('Fit to screen'), findsNothing, reason: 'a wrapped pane has no zoom');

      await tester.tap(find.byKey(const ValueKey('look-dot-5')));
      await tester.pump();
      expect(size, terminalFontSteps.last);

      await tester.tap(find.bySemanticsLabel('Larger text'));
      await tester.pump();
      expect(size, terminalFontSteps.last);

      await tester.tap(find.bySemanticsLabel('Smaller text'));
      await tester.pump();
      expect(size, terminalFontSteps[4]);
    });
  });
}
