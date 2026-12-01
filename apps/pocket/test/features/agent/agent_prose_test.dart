import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:lotus_pocket/app/theme/app_theme.dart';
import 'package:lotus_pocket/app/theme/theme.dart';
import 'package:lotus_pocket/features/agent/link_target.dart';
import 'package:lotus_pocket/features/agent/prose/code_block_view.dart';
import 'package:lotus_pocket/features/agent/prose/prose_theme.dart';
import 'package:lotus_pocket/features/agent/prose/table_view.dart';
import 'package:lotus_pocket/features/agent/widgets/agent_prose.dart';

Future<void> pumpProse(
  WidgetTester tester,
  String markdown, {
  Reading reading = Reading.standard,
  void Function(BuildContext, LinkTarget)? onLink,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      theme: buildAppTheme(),
      home: Scaffold(
        body: ReadingScope(
          reading: reading,
          child: SingleChildScrollView(child: AgentProse(text: markdown, onLink: onLink)),
        ),
      ),
    ),
  );
  await tester.pump();
}

/// Every string on screen, from a plain [Text] or a rich span.
List<String> renderedText(WidgetTester tester) => tester
    .widgetList<Text>(find.byType(Text))
    .map((w) => w.data ?? w.textSpan?.toPlainText() ?? '')
    .toList();

TextStyle bodyStyleOf(WidgetTester tester, String words) => tester
    .widget<Text>(find.byWidgetPredicate((w) => w is Text && (w.textSpan?.toPlainText().contains(words) ?? false)))
    .textSpan!
    .style!;

void main() {
  group('reading size', () {
    testWidgets('the body reads at 15.5 by default', (tester) async {
      await pumpProse(tester, 'Done. SSH has its own transport now.');
      expect(bodyStyleOf(tester, 'Done.').fontSize, 15.5);
    });

    testWidgets('scales with the operator\'s Reading, so Settings can change it', (tester) async {
      await pumpProse(tester, 'Done.', reading: const Reading(scale: 1.2));
      expect(bodyStyleOf(tester, 'Done.').fontSize, closeTo(18.6, 0.001));
    });

    testWidgets('a mono reading font changes the body face', (tester) async {
      await pumpProse(tester, 'Done.', reading: const Reading(font: ReadingFont.mono));
      expect(bodyStyleOf(tester, 'Done.').fontFamily, AppTokens.dark.mono.fontFamily);
    });

    test('a scale outside the range is clamped', () {
      expect(Reading.standard.copyWith(scale: 9).scale, Reading.maxScale);
      expect(Reading.standard.copyWith(scale: 0).scale, Reading.minScale);
    });
  });

  testWidgets('[2] stays a bracketed digit inside a sentence', (tester) async {
    await pumpProse(tester, 'Pilih opsi [2] pada baris [42] file itu.');
    expect(renderedText(tester).join('\n'), contains('Pilih opsi [2] pada baris [42] file itu.'));
  });

  testWidgets('a bare path is a link that opens through onLink', (tester) async {
    LinkTarget? opened;
    await pumpProse(tester, 'See lib/app/main.dart for it.', onLink: (_, t) => opened = t);

    final paragraph = tester.renderObject<RenderParagraph>(find.byType(RichText).first);
    final box = paragraph.getBoxesForSelection(const TextSelection(baseOffset: 4, extentOffset: 8)).first;
    await tester.tapAt(paragraph.localToGlobal(box.toRect().center));
    expect(opened, isNotNull);
  });

  group('tables', () {
    const table = '| kolom | nilai |\n'
        '|---|--:|\n'
        '| encoder | 12 |\n'
        '| pembatas | 340 |';

    testWidgets('draw as a TableView with every cell', (tester) async {
      await pumpProse(tester, table);
      expect(find.byType(TableView), findsOneWidget);
      for (final word in ['kolom', 'nilai', 'encoder', '12', 'pembatas', '340']) {
        expect(renderedText(tester), contains(word));
      }
    });

    testWidgets('have a hairline between every cell, inside one rounded frame', (tester) async {
      await pumpProse(tester, table);
      final grid = tester.widget<Table>(find.byType(Table));
      expect(grid.border!.horizontalInside.width, 0.5);
      expect(grid.border!.verticalInside.width, 0.5);
      expect(grid.border!.top, BorderSide.none, reason: 'the frame draws the outside, once');
    });

    testWidgets('Copy table copies tab-separated rows', (tester) async {
      final copied = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') copied.add((call.arguments as Map)['text'] as String);
        return null;
      });
      addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));

      await pumpProse(tester, table);
      await tester.tap(find.text('Copy table'));
      await tester.pump();
      expect(copied, ['kolom\tnilai\nencoder\t12\npembatas\t340']);
      expect(find.text('Copied'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
    });

    testWidgets('scrolled to its last column, it stays there', (tester) async {
      tester.view.physicalSize = const Size(360, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final wide = '| a | b | c |\n|---|---|---|\n| ${'x' * 60} | ${'y' * 60} | ${'z' * 60} |';
      await pumpProse(tester, wide);

      final scroller = find.descendant(of: find.byType(TableView), matching: find.byType(Scrollable));
      final position = tester.state<ScrollableState>(scroller).position;
      position.jumpTo(position.maxScrollExtent);
      await tester.pump();
      await tester.pump();

      // The bug this pins: the fade came off at the end, the tree changed shape, and
      // the scroller was rebuilt at offset 0.
      expect(tester.state<ScrollableState>(scroller).position.pixels, position.maxScrollExtent);
      expect(position.maxScrollExtent, greaterThan(0));
    });

    testWidgets('right-align a column the markdown marks so', (tester) async {
      await pumpProse(tester, table);
      final cell = tester.widget<Text>(find.byWidgetPredicate((w) => w is Text && w.textSpan?.toPlainText() == '340'));
      expect(cell.textAlign, TextAlign.end);
    });

    testWidgets('scroll sideways rather than squeezing columns', (tester) async {
      await pumpProse(tester, table);
      final scroller = find.descendant(of: find.byType(TableView), matching: find.byType(SingleChildScrollView));
      expect(tester.widget<SingleChildScrollView>(scroller).scrollDirection, Axis.horizontal);
    });
  });

  group('code blocks', () {
    testWidgets('show the language and a Copy that copies the code', (tester) async {
      final copied = <String>[];
      tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
        if (call.method == 'Clipboard.setData') copied.add((call.arguments as Map)['text'] as String);
        return null;
      });
      addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(SystemChannels.platform, null));

      await pumpProse(tester, 'jalankan\n\n```bash\nadb devices\n```\n');
      expect(find.byType(CodeBlockView), findsOneWidget);
      expect(renderedText(tester), contains('bash'));
      expect(renderedText(tester).join(), contains('adb devices'));

      await tester.tap(find.text('Copy'));
      await tester.pump();
      expect(copied, ['adb devices']);
      expect(renderedText(tester), contains('Copied'));
      await tester.pump(const Duration(seconds: 2));
      expect(renderedText(tester), contains('Copy'));
    });

    testWidgets('a long block folds until Show all is pressed', (tester) async {
      final lines = [for (var i = 0; i < codeFoldLines + 6; i++) 'line $i'].join('\n');
      await pumpProse(tester, '```\n$lines\n```');
      final label = 'Show all ${codeFoldLines + 6} lines';
      expect(find.text(label), findsOneWidget);

      await tester.tap(find.text(label));
      await tester.pump();
      expect(find.text(label), findsNothing);
    });

    testWidgets('a short block does not fold', (tester) async {
      await pumpProse(tester, '```\none\ntwo\n```');
      expect(find.textContaining('Show all'), findsNothing);
    });
  });

  testWidgets('lists number from their start and mark tasks', (tester) async {
    await pumpProse(tester, '3. tiga\n4. empat\n\n- [x] selesai\n- [ ] belum');
    final text = renderedText(tester);
    expect(text, containsAll(['3.', '4.', 'tiga', 'selesai', 'belum']));
  });

  testWidgets('an alert shows its kind as a word, not markup', (tester) async {
    await pumpProse(tester, '> [!WARNING]\n> Jangan restart host.');
    expect(renderedText(tester), containsAll(['Warning', 'Jangan restart host.']));
    expect(renderedText(tester).join(), isNot(contains('[!')));
  });

  testWidgets('a heading uses the heading style, bigger than the body', (tester) async {
    await pumpProse(tester, '## Temuan\n\nBadan teks.');
    final theme = ProseTheme.of(tester.element(find.byType(AgentProse)));
    expect(bodyStyleOf(tester, 'Temuan').fontSize, theme.h2.fontSize);
    expect(theme.h2.fontSize, greaterThan(theme.body.fontSize!));
  });
}
